package models

// Category defines an automatic extension-based download category (Compressed, Documents, etc.).
type Category struct {
	ID         int64  `json:"id"`
	Name       string `json:"name"`
	Extensions string `json:"extensions"` // comma-separated lowercase extensions
	SaveDir    string `json:"saveDir"`
	SortOrder  int    `json:"sortOrder"`
	IsSystem   bool   `json:"isSystem"`
	Count      int    `json:"count"`
}

// CategorySummary aggregates sidebar counts for All, Unfinished, Finished, Queues, and subcategories.
type CategorySummary struct {
	AllCount        int            `json:"allCount"`
	UnfinishedCount int            `json:"unfinishedCount"`
	FinishedCount   int            `json:"finishedCount"`
	CategoryCounts  map[string]int `json:"categoryCounts"`
	QueueCounts     map[string]int `json:"queueCounts"`
}
