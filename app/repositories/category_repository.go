package repositories

import (
	"database/sql"
	"fmt"

	"ngun-x/app/models"
)

// CategoryRepository manages extension categories in SQLite.
type CategoryRepository struct {
	db *sql.DB
}

// NewCategoryRepository creates a new CategoryRepository.
func NewCategoryRepository(db *sql.DB) *CategoryRepository {
	return &CategoryRepository{db: db}
}

// FindAll returns all categories ordered by sort_order.
func (r *CategoryRepository) FindAll() ([]models.Category, error) {
	rows, err := r.db.Query(`
		SELECT c.id, c.name, c.extensions, c.save_dir, c.sort_order, c.is_system,
		       (SELECT COUNT(1) FROM downloads d WHERE d.category = c.name) AS item_count
		FROM categories c
		ORDER BY c.sort_order ASC, c.name ASC`)
	if err != nil {
		return nil, fmt.Errorf("list categories: %w", err)
	}
	defer rows.Close()

	list := make([]models.Category, 0)
	for rows.Next() {
		var c models.Category
		var isSys int
		if err := rows.Scan(&c.ID, &c.Name, &c.Extensions, &c.SaveDir, &c.SortOrder, &isSys, &c.Count); err != nil {
			return nil, err
		}
		c.IsSystem = isSys != 0
		list = append(list, c)
	}
	return list, rows.Err()
}

// Update updates a category's extensions and custom save directory.
func (r *CategoryRepository) Update(c models.Category) error {
	_, err := r.db.Exec(`
		UPDATE categories
		SET extensions = ?, save_dir = ?
		WHERE name = ?`, c.Extensions, c.SaveDir, c.Name)
	return err
}

// Create adds a custom user category.
func (r *CategoryRepository) Create(name, extensions, saveDir string) error {
	_, err := r.db.Exec(`
		INSERT INTO categories (name, extensions, save_dir, sort_order, is_system)
		VALUES (?, ?, ?, (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM categories), 0)`,
		name, extensions, saveDir)
	return err
}

// Delete removes a non-system category.
func (r *CategoryRepository) Delete(name string) error {
	_, err := r.db.Exec(`DELETE FROM categories WHERE name = ? AND is_system = 0`, name)
	return err
}
