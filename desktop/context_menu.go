package main

import "github.com/egoist/mygo"

// The frontend owns component context menus. MyGo does not call this handler
// when the DOM event was prevented, so this only filters native WebView menus.
func guardWebViewContextMenu(event *mygo.ContextMenuEvent) {
	if event.DefaultPrevented() {
		return
	}
	if event.Menu == nil || (!event.Editable && event.SelectionText == "") {
		event.PreventDefault()
		return
	}

	if event.Editable {
		// Leave native edit commands and platform spellchecking/IME alone.
		event.Menu.Remove(
			mygo.ContextMenuBack, mygo.ContextMenuForward, mygo.ContextMenuReload,
			mygo.ContextMenuStop, mygo.ContextMenuInspect, mygo.ContextMenuPrint,
			mygo.ContextMenuOpenLink, mygo.ContextMenuOpenLinkInNewWindow,
			mygo.ContextMenuDownloadLink, mygo.ContextMenuCopyLink,
			mygo.ContextMenuOpenImageInNewWindow, mygo.ContextMenuDownloadImage,
			mygo.ContextMenuCopyImage, mygo.ContextMenuCopyImageURL,
			"saveAs", "webCapture", "createQrCode",
		)
		return
	}

	// Read-only selection: keep the platform's actual Copy/Select All actions.
	// Hiding unknown items also handles unlabeled WebKit menu IDs.
	for _, item := range event.Menu.Items() {
		switch item.ID {
		case mygo.ContextMenuCopy, mygo.ContextMenuSelectAll:
		default:
			item.SetVisible(false)
		}
	}
}
