package main

import (
	"testing"

	"github.com/egoist/mygo"
)

func TestGuardWebViewContextMenu(t *testing.T) {
	for _, tc := range []struct {
		name     string
		editable bool
		selected string
		canceled bool
		blocked  bool
	}{
		{"page with link or image", false, "", false, true},
		{"editable even without selection", true, "", false, false},
		{"copy selected text", false, "选中文字", false, false},
		{"component prevented", false, "", true, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			menu := mygo.NewMenu([]*mygo.MenuItem{
				{ID: mygo.ContextMenuCopy, Label: "Copy"},
				{ID: mygo.ContextMenuPaste, Label: "Paste"},
				{ID: mygo.ContextMenuSpellingGuess, Label: "Suggestion"},
				{ID: mygo.ContextMenuBack, Label: "Back"},
				{ID: mygo.ContextMenuReload, Label: "Reload"},
				{ID: mygo.ContextMenuCopyLink, Label: "Copy link"},
				{ID: "saveAs", Label: "Save as"},
			})
			event := &mygo.ContextMenuEvent{Editable: tc.editable, SelectionText: tc.selected, Menu: menu}
			if tc.canceled {
				event.PreventDefault()
			}
			guardWebViewContextMenu(event)
			if event.DefaultPrevented() != tc.blocked {
				t.Fatal("unexpected native menu cancellation")
			}
			if tc.blocked {
				return
			}
			visible := func(id string) bool {
				item := menu.ItemByID(id)
				return item != nil && !item.Hidden
			}
			for _, id := range []string{mygo.ContextMenuBack, mygo.ContextMenuReload, mygo.ContextMenuCopyLink, "saveAs"} {
				if visible(id) {
					t.Fatalf("browser action %q remains", id)
				}
			}
			if !visible(mygo.ContextMenuCopy) ||
				visible(mygo.ContextMenuPaste) != tc.editable ||
				visible(mygo.ContextMenuSpellingGuess) != tc.editable {
				t.Fatal("incorrect edit/selection actions")
			}
		})
	}
}
