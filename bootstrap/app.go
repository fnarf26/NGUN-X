//go:build !bindings

package bootstrap

import (
	"context"
	"fmt"
	"log"
	"time"

	"ngun-x/app/controllers"
	"ngun-x/app/repositories"
	"ngun-x/app/services"
	"ngun-x/config"
	"ngun-x/database"
	"ngun-x/routes"

	"github.com/wailsapp/wails/v2/pkg/runtime"
)

// Application holds all wired dependencies for NGUN-X (DI container).
type Application struct {
	AppConfig config.AppConfig
	DB        *database.SQLite
	Events    *services.EventBus

	// Services
	SpeedLimiter   *services.SpeedLimiterService
	FileAssembler  *services.FileAssemblerService
	DownloadEngine *services.DownloadEngineService
	QueueScheduler *services.QueueSchedulerService
	Updater        *services.UpdateService

	// Controllers (bound to Wails frontend)
	DownloadController *controllers.DownloadController
	CategoryController *controllers.CategoryController
	SettingsController *controllers.SettingsController
	QueueController    *controllers.QueueController
	WindowController   *controllers.WindowController
	ChildController    *controllers.ChildController

	// Localhost HTTP/WebSocket Bridge
	Bridge *routes.BridgeServer

	unsubWails func()
}

// Boot initializes configuration, SQLite WAL database, repositories, services,
// controllers, and the localhost bridge server.
func Boot() (*Application, error) {
	appCfg := config.DefaultAppConfig()
	dbCfg := config.DefaultDatabaseConfig(appCfg.DataDir)
	dlCfg := config.DefaultDownloaderConfig()

	db, err := database.Connect(dbCfg)
	if err != nil {
		return nil, fmt.Errorf("bootstrap database: %w", err)
	}

	// Repositories
	downloadRepo := repositories.NewDownloadRepository(db.DB)
	chunkRepo := repositories.NewChunkRepository(db.DB)
	categoryRepo := repositories.NewCategoryRepository(db.DB)
	settingRepo := repositories.NewSettingRepository(db.DB, appCfg, dlCfg)
	queueRepo := repositories.NewQueueRepository(db.DB)

	// Recover cleanly from any interrupted session
	_ = downloadRepo.ResetActiveToPaused()

	settings, err := settingRepo.LoadAppSettings()
	if err != nil {
		_ = db.Close()
		return nil, fmt.Errorf("load settings: %w", err)
	}

	// Core Services
	events := services.NewEventBus()
	speedLimiter := services.NewSpeedLimiterService(settings.GlobalSpeedLimitOn, settings.GlobalSpeedLimitBPS)
	assembler := services.NewFileAssemblerService(dlCfg.TempExtension)
	engine := services.NewDownloadEngineService(
		appCfg, dlCfg,
		downloadRepo, chunkRepo, categoryRepo, settingRepo,
		speedLimiter, assembler, events,
	)
	scheduler := services.NewQueueSchedulerService(queueRepo, downloadRepo, engine, events)
	updater := services.NewUpdateService(appCfg.Version, appCfg.DataDir, events)

	// Controllers
	downloadCtrl := controllers.NewDownloadController(downloadRepo, engine, events)
	categoryCtrl := controllers.NewCategoryController(categoryRepo, downloadRepo)
	settingsCtrl := controllers.NewSettingsController(settingRepo, speedLimiter, engine, events)
	settingsCtrl.SetUpdateService(updater)
	queueCtrl := controllers.NewQueueController(queueRepo, scheduler)
	windowCtrl := controllers.NewWindowController(events)
	childCtrl := controllers.NewChildController(controllers.ChildWindowConfig{IsChild: false})

	// Localhost Bridge Server
	bridgePort := settings.BridgePort
	if bridgePort <= 0 {
		bridgePort = appCfg.BridgePort
	}
	if !settings.BridgeEnabled {
		// Still bind an ephemeral loopback port so native child OS windows work seamlessly
		bridgePort = 0
	}
	bridge := routes.NewBridgeServer(appCfg.BridgeHost, bridgePort, appCfg.Version, downloadCtrl, events)
	bridge.AttachControllers(categoryCtrl, settingsCtrl, queueCtrl, windowCtrl)
	windowCtrl.SetBridgeAddressProvider(bridge.Address)
	settingsCtrl.SetBridgeInspector(bridge)

	return &Application{
		AppConfig:          appCfg,
		DB:                 db,
		Events:             events,
		SpeedLimiter:       speedLimiter,
		FileAssembler:      assembler,
		DownloadEngine:     engine,
		QueueScheduler:     scheduler,
		Updater:            updater,
		DownloadController: downloadCtrl,
		CategoryController: categoryCtrl,
		SettingsController: settingsCtrl,
		QueueController:    queueCtrl,
		WindowController:   windowCtrl,
		ChildController:    childCtrl,
		Bridge:             bridge,
	}, nil
}

// OnStartup is invoked by Wails once the native desktop window context is ready.
func (a *Application) OnStartup(ctx context.Context) {
	a.DownloadController.SetContext(ctx)
	a.ChildController.SetContext(ctx)

	// Forward all Engine EventBus events to the Wails frontend
	a.unsubWails = a.Events.Subscribe(func(event string, payload any) {
		runtime.EventsEmit(ctx, event, payload)
	})

	quitApp := func() {
		a.WindowController.SetForceQuit(true)
		a.WindowController.CloseAllChildren()
		runtime.Quit(ctx)
	}
	a.WindowController.SetIdleAfterMainCloseHooks(func() int {
		return a.DownloadEngine.ActiveCount()
	}, quitApp)
	a.DownloadEngine.SetOnQuitRequest(quitApp)
	if a.Updater != nil {
		a.Updater.SetOnQuitRequest(quitApp)
	}

	a.QueueScheduler.StartBackgroundLoop()
	a.DownloadEngine.MediaTools().EnsureYtDlpAsync()
	go func() {
		_ = services.RegisterNativeMessagingHosts(a.AppConfig.DataDir)
	}()

	a.Bridge.SetShowMainWindowHandler(func() {
		a.WindowController.SetMainHidden(false)
		runtime.WindowUnminimise(ctx)
		runtime.WindowShow(ctx)
		runtime.WindowSetAlwaysOnTop(ctx, true)
		go func() {
			time.Sleep(200 * time.Millisecond)
			runtime.WindowSetAlwaysOnTop(ctx, false)
		}()
	})

	// Always start loopback bridge so spawned native OS child windows communicate in real time
	if err := a.Bridge.Start(); err != nil {
		log.Printf("[NGUN-X] Warning: Localhost bridge failed to start: %v", err)
	} else {
		log.Printf("[NGUN-X] Localhost bridge listening on http://%s", a.Bridge.Address())
	}
}

// OnBeforeClose prevents closing the main window while blocking modal windows (Options,
// Scheduler, Add URL, Delete Confirm, About) remain open, while allowing the main window
// to hide cleanly when only download lifecycle windows (progress, download-info, complete)
// are open.
func (a *Application) OnBeforeClose(ctx context.Context) bool {
	if !a.WindowController.CanCloseMainWindow() {
		return true
	}
	if a.WindowController.HasAnyChildren() {
		a.WindowController.SetMainHidden(true)
		runtime.WindowHide(ctx)
		return true
	}
	return false
}

// OnShutdown cleanly pauses active downloads, flushes SQLite WAL, and stops background servers.
func (a *Application) OnShutdown(_ context.Context) {
	if a.unsubWails != nil {
		a.unsubWails()
	}
	a.WindowController.CloseAllChildren()
	a.QueueScheduler.StopBackgroundLoop()
	_ = a.Bridge.Stop()
	a.DownloadEngine.Shutdown()
	_ = a.DB.Close()
}
