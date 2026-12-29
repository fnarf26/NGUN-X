CREATE TABLE IF NOT EXISTS downloads (
    id TEXT PRIMARY KEY,
    url TEXT NOT NULL,
    final_url TEXT NOT NULL DEFAULT '',
    file_name TEXT NOT NULL,
    save_path TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'General',
    queue_name TEXT NOT NULL DEFAULT 'Main Download Queue',
    total_size INTEGER NOT NULL DEFAULT 0,
    downloaded INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'queued',
    status_text TEXT NOT NULL DEFAULT 'Queued',
    resume_capable INTEGER NOT NULL DEFAULT 0,
    connections INTEGER NOT NULL DEFAULT 8,
    speed_limit_bps INTEGER NOT NULL DEFAULT 0,
    transfer_rate INTEGER NOT NULL DEFAULT 0,
    time_left_sec INTEGER NOT NULL DEFAULT -1,
    description TEXT NOT NULL DEFAULT '',
    headers_json TEXT NOT NULL DEFAULT '{}',
    cookies TEXT NOT NULL DEFAULT '',
    user_agent TEXT NOT NULL DEFAULT '',
    referer TEXT NOT NULL DEFAULT '',
    completion_action TEXT NOT NULL DEFAULT '{"notify":true,"openFile":false,"openFolder":false,"quitApp":false}',
    error_message TEXT NOT NULL DEFAULT '',
    last_try_at DATETIME,
    completed_at DATETIME,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_downloads_status ON downloads(status);
CREATE INDEX IF NOT EXISTS idx_downloads_category ON downloads(category);
CREATE INDEX IF NOT EXISTS idx_downloads_queue ON downloads(queue_name);
