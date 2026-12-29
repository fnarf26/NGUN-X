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
}

// Boot returns empty controller instances for Wails bindings reflection.
func Boot() (*Application, error) {
	return &Application{
		DownloadController: &controllers.DownloadController{},
		CategoryController: &controllers.CategoryController{},
		SettingsController: &controllers.SettingsController{},
		QueueController:    &controllers.QueueController{},
	}, nil
}

// OnStartup is a no-op during bindings generation.
func (a *Application) OnStartup(_ context.Context) {}

// OnShutdown is a no-op during bindings generation.
func (a *Application) OnShutdown(_ context.Context) {}
