package main

import (
	"context"
	"embed"
	"log"
	"os"
	"time"

	"ngun-x/app/controllers"
	"ngun-x/app/services"
	"ngun-x/bootstrap"
	"ngun-x/config"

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
	// One-shot registration of Chrome/Edge/Brave/Firefox Native Messaging manifests (e.g. from installer)
	if services.IsRegisterNativeHostInvocation(os.Args) {
		_ = services.RegisterNativeMessagingHosts(config.DefaultAppConfig().DataDir)
		return
	}

	// Browser Native Messaging host mode: wakes hidden background bridge when NGUN-X isn't open
	if services.IsNativeMessagingInvocation(os.Args) {
		_ = services.RunNativeMessagingHost()
		return
	}

	// Spawned native OS child window mode (Options, Scheduler, Add URL, Progress, Delete, About)
	if childMode := os.Getenv("NGUNX_WINDOW_MODE"); childMode != "" {
		runChildOSWindow(childMode)
		return
	}

	startHidden := os.Getenv("NGUNX_START_HIDDEN") == "1"

	// Single-instance check: if a background/main NGUN-X instance is already serving :45890,
	// reveal its main window (on normal launch) and exit cleanly.
	if services.IsBridgeHealthy(services.DefaultBridgeURL) {
		if !startHidden {
			services.WakeExistingMainWindow(services.DefaultBridgeURL)
		}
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
		StartHidden:      startHidden,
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
		DisableResize:    true,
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
	case "download-info":
		return "Download File Info — NGUN-X", 700, 300, 660, 290
	case "options":
		return "NGUN-X Options", 740, 570, 620, 460
	case "scheduler":
		return "Scheduler & Queue Manager — NGUN-X", 640, 460, 480, 340
	case "progress":
		return "Download Progress — NGUN-X", 680, 580, 480, 360
	case "complete":
		return "Download complete — NGUN-X", 480, 265, 420, 230
	case "delete-confirm":
		return "Confirm Delete — NGUN-X", 460, 260, 380, 230
	case "about":
		return "About NGUN-X", 500, 520, 460, 480
	default:
		return "NGUN-X", 560, 440, 400, 300
	}
}
