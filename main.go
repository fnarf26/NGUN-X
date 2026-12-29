package main

import (
	"embed"
	"log"

	"ngun-x/bootstrap"

	"github.com/wailsapp/wails/v2"
	"github.com/wailsapp/wails/v2/pkg/options"
	"github.com/wailsapp/wails/v2/pkg/options/assetserver"
	"github.com/wailsapp/wails/v2/pkg/options/linux"
	"github.com/wailsapp/wails/v2/pkg/options/windows"
)

//go:embed all:frontend/dist
var assets embed.FS

//go:embed build/appicon.png
var appIcon []byte

func main() {
	app, err := bootstrap.Boot()
	if err != nil {
		log.Fatalf("Failed to initialize NGUN-X: %v", err)
	}

	err = wails.Run(&options.App{
		Title:            "NGUN-X — High-Speed Download Manager",
		Width:            1240,
		Height:           760,
		MinWidth:         480,
		MinHeight:        360,
		BackgroundColour: &options.RGBA{R: 248, G: 250, B: 252, A: 255},
		AssetServer: &assetserver.Options{
			Assets: assets,
		},
		OnStartup:     app.OnStartup,
		OnBeforeClose: app.OnBeforeClose,
		OnShutdown:    app.OnShutdown,
		Bind: []any{
			app.DownloadController,
			app.CategoryController,
			app.SettingsController,
			app.QueueController,
			app.WindowController,
		},
		Windows: &windows.Options{
			WebviewIsTransparent: false,
			WindowIsTranslucent:  false,
			DisableWindowIcon:    false,
		},
		Linux: &linux.Options{
			Icon:                appIcon,
			WindowIsTranslucent: false,
		},
	})
	if err != nil {
		log.Fatalf("Wails runtime error: %v", err)
	}
}
