package main

import (
	"context"
	"embed"
	"log"
	"os"
	"time"

	"ngun-x/app/controllers"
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
	// Spawned native OS child window mode (Options, Scheduler, Add URL, Progress, Delete, About)
	if childMode := os.Getenv("NGUNX_WINDOW_MODE"); childMode != "" {
		runChildOSWindow(childMode)
		return
	}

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
			app.ChildController,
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

func runChildOSWindow(mode string) {
	param := os.Getenv("NGUNX_WINDOW_PARAM")
	key := os.Getenv("NGUNX_WINDOW_KEY")
	bridgeAddr := os.Getenv("NGUNX_BRIDGE_ADDR")
	if bridgeAddr == "" {
		bridgeAddr = "127.0.0.1:45890"
	}

	title, width, height, minW, minH := childWindowDimensions(mode)

	childCtrl := controllers.NewChildController(controllers.ChildWindowConfig{
		IsChild:    true,
		Mode:       mode,
		Param:      param,
		Key:        key,
		BridgeAddr: bridgeAddr,
	})

	err := wails.Run(&options.App{
		Title:            title,
		Width:            width,
		Height:           height,
		MinWidth:         minW,
		MinHeight:        minH,
		BackgroundColour: &options.RGBA{R: 255, G: 255, B: 255, A: 255},
		AssetServer: &assetserver.Options{
			Assets: assets,
		},
		OnStartup: func(ctx context.Context) {
			childCtrl.SetContext(ctx)
			go func() {
				time.Sleep(90 * time.Millisecond)
				childCtrl.BringToFront()
			}()
		},
		Bind: []any{
			childCtrl,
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
		log.Fatalf("Child window runtime error: %v", err)
	}
}

func childWindowDimensions(mode string) (title string, width, height, minW, minH int) {
	switch mode {
	case "add-url":
		return "Add New Download — NGUN-X", 620, 560, 440, 380
	case "options":
		return "NGUN-X Options", 670, 560, 480, 400
	case "scheduler":
		return "Scheduler & Queue Manager — NGUN-X", 640, 460, 480, 340
	case "progress":
		return "Download Progress — NGUN-X", 680, 580, 480, 360
	case "complete":
		return "Download complete — NGUN-X", 480, 265, 420, 230
	case "delete-confirm":
		return "Confirm Delete — NGUN-X", 460, 260, 380, 230
	case "about":
		return "About NGUN-X", 460, 390, 380, 330
	default:
		return "NGUN-X", 560, 440, 400, 300
	}
}
