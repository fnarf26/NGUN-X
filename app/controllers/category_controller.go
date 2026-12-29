package controllers

import (
	"ngun-x/app/models"
	"ngun-x/app/repositories"
)

// CategoryController exposes category management and sidebar count summaries to Wails UI.
type CategoryController struct {
	categoryRepo *repositories.CategoryRepository
	downloadRepo *repositories.DownloadRepository
}

// NewCategoryController constructs a CategoryController.
func NewCategoryController(
	categoryRepo *repositories.CategoryRepository,
	downloadRepo *repositories.DownloadRepository,
) *CategoryController {
	return &CategoryController{
		categoryRepo: categoryRepo,
		downloadRepo: downloadRepo,
	}
}

// ListCategories returns all download categories ordered for the sidebar.
func (c *CategoryController) ListCategories() ([]models.Category, error) {
	return c.categoryRepo.FindAll()
}

// GetSummary returns aggregated counts for All, Unfinished, Finished, categories, and queues.
func (c *CategoryController) GetSummary() (models.CategorySummary, error) {
	return c.downloadRepo.GetSummary()
}

// CreateCategory adds a new custom category.
func (c *CategoryController) CreateCategory(name, extensions, saveDir string) error {
	return c.categoryRepo.Create(name, extensions, saveDir)
}

// UpdateCategory updates extensions or save folder for an existing category.
func (c *CategoryController) UpdateCategory(cat models.Category) error {
	return c.categoryRepo.Update(cat)
}

// DeleteCategory removes a custom (non-system) category.
func (c *CategoryController) DeleteCategory(name string) error {
	return c.categoryRepo.Delete(name)
}
