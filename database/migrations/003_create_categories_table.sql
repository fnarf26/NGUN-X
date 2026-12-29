CREATE TABLE IF NOT EXISTS categories (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE,
    extensions TEXT NOT NULL DEFAULT '',
    save_dir TEXT NOT NULL DEFAULT '',
    sort_order INTEGER NOT NULL DEFAULT 0,
    is_system INTEGER NOT NULL DEFAULT 1
);

INSERT OR IGNORE INTO categories (name, extensions, sort_order, is_system) VALUES
    ('Compressed', 'zip,rar,7z,tar,gz,bz2,xz,tgz,iso,cab,zst', 1, 1),
    ('Documents', 'pdf,doc,docx,xls,xlsx,ppt,pptx,txt,md,csv,rtf,odt,epub,json,xml', 2, 1),
    ('Music', 'mp3,wav,flac,aac,ogg,m4a,wma,opus,aiff', 3, 1),
    ('Programs', 'exe,msi,dmg,pkg,deb,rpm,appimage,apk,bat,sh,bin,jar,dll', 4, 1),
    ('Video', 'mp4,mkv,avi,mov,wmv,flv,webm,m4v,mpeg,mpg,3gp,ts', 5, 1),
    ('General', '', 6, 1);
