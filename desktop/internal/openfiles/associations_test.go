package openfiles

import (
	"encoding/json"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

// Windows 注册扩展名，Linux 依据 MIME 关联，macOS 还要匹配 Info.plist 中的 UTI。
func TestPackagedFileAssociationsMatchOpenQueue(t *testing.T) {
	data, err := os.ReadFile("../../mygo.json")
	if err != nil {
		t.Fatal(err)
	}
	var config struct {
		FileAssociations []struct {
			Ext            []string
			MimeType, Role string
		}
		MacOS struct {
			InfoPlist struct {
				UTImportedTypeDeclarations []struct {
					UTTypeIdentifier       string
					UTTypeTagSpecification struct {
						Extensions []string `json:"public.filename-extension"`
					}
				}
				CFBundleDocumentTypes []struct {
					CFBundleTypeExtensions, LSItemContentTypes []string
					CFBundleTypeRole, LSHandlerRank            string
				}
			}
		}
	}
	if err := json.Unmarshal(data, &config); err != nil {
		t.Fatal(err)
	}
	var registered []string
	for _, association := range config.FileAssociations {
		registered = append(registered, association.Ext...)
		if association.MimeType == "" {
			t.Fatal("missing MIME type", association.Ext)
		}
	}
	if !slices.Equal(registered, Extensions) {
		t.Fatalf("installer=%v queue=%v", registered, Extensions)
	}
	plist := config.MacOS.InfoPlist
	for _, ext := range []string{"mm", "mmap", "mup", "km"} {
		t.Run(ext, func(t *testing.T) {
			var uti string
			for _, decl := range plist.UTImportedTypeDeclarations {
				if slices.Contains(decl.UTTypeTagSpecification.Extensions, ext) {
					uti = decl.UTTypeIdentifier
				}
			}
			if uti == "" {
				t.Fatal("missing imported UTI")
			}
			var viewer bool
			for _, doc := range plist.CFBundleDocumentTypes {
				if slices.Contains(doc.CFBundleTypeExtensions, ext) && slices.Contains(doc.LSItemContentTypes, uti) {
					viewer = doc.CFBundleTypeRole == "Viewer" && doc.LSHandlerRank == "Alternate"
				}
			}
			if !viewer {
				t.Fatal("missing macOS alternate viewer")
			}
			q := New()
			path := filepath.Join(t.TempDir(), "公开样例."+strings.ToUpper(ext))
			if err := os.WriteFile(path, []byte("sample"), 0600); err != nil {
				t.Fatal(err)
			}
			items := q.Add([]string{path})
			if len(items) != 1 || items[0].Ext != ext {
				t.Fatalf("unexpected queue: %v", items)
			}
			body, _, err := q.Read(items[0].ID)
			if err != nil || string(body) != "sample" {
				t.Fatalf("read: %q, %v", body, err)
			}
			q.Remove(items[0].ID)
			if src, err := os.ReadFile(path); err != nil || string(src) != "sample" {
				t.Fatal("source changed")
			}
		})
	}
}
