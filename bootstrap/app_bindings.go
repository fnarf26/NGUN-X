//go:build bindings

package bootstrap

import (
	"context"

	"ngun-x/app/controllers"
)

// Application is a lightweight stub used solely when Wails CLI inspects bound
// controller methods via `-tags bindings`, avoiding filesystem/DB side effects at build time.
type Application struct {
	DownloadController *controllers.DownloadController
	CategoryController *controllers.CategoryController
	SettingsController *controllers.SettingsController
	QueueController    *controllers.QueueController
	WindowController   *controllers.WindowController
	ChildController    *controllers.ChildController
}

// Boot returns empty controller instances for Wails bindings reflection.
func Boot() (*Application, error) {
	return &Application{
		DownloadController: &controllers.DownloadController{},
		CategoryController: &controllers.CategoryController{},
		SettingsController: &controllers.SettingsController{},
		QueueController:    &controllers.QueueController{},
		WindowController:   &controllers.WindowController{},
		ChildController:    &controllers.ChildController{},
	}, nil
}

// OnStartup is a no-op during bindings generation.
func (a *Application) OnStartup(_ context.Context) {}

// OnBeforeClose is a no-op during bindings generation.
func (a *Application) OnBeforeClose(_ context.Context) bool { return false }

// OnShutdown is a no-op during bindings generation.
func (a *Application) OnShutdown(_ context.Context) {}
