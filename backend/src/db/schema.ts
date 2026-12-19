import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

let dbInstance: DatabaseSync | null = null;

export function getDbPath(): string {
  const configured = process.env.DB_PATH || './data/existing_erp.sqlite';
  return path.isAbsolute(configured) ? configured : path.resolve(process.cwd(), configured);
}

export function getDb(): DatabaseSync {
  if (dbInstance) return dbInstance;

  const dbPath = getDbPath();
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });

  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');

  initializeSchema(db);
  dbInstance = db;
  return db;
}

export function closeDb(): void {
  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
  }
}

export function initializeSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS Products (
      ProductID INTEGER PRIMARY KEY AUTOINCREMENT,
      ProductCode TEXT NOT NULL UNIQUE,
      ProductName TEXT NOT NULL,
      Category TEXT NOT NULL,
      Unit TEXT NOT NULL DEFAULT 'Adet',
      StockQuantity INTEGER NOT NULL DEFAULT 0 CHECK (StockQuantity >= 0),
      VatRate REAL NOT NULL DEFAULT 20,
      ProductImage TEXT NOT NULL,
      Description TEXT,
      IsActive INTEGER NOT NULL DEFAULT 1,
      UpdatedAt TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS Customers (
      CustomerID INTEGER PRIMARY KEY AUTOINCREMENT,
      CustomerCode TEXT NOT NULL UNIQUE,
      CustomerName TEXT NOT NULL,
      TaxOffice TEXT,
      TaxNumber TEXT,
      Phone TEXT,
      Address TEXT,
      IsActive INTEGER NOT NULL DEFAULT 1,
      CreatedAt TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS CustomerPrices (
      CustomerID INTEGER NOT NULL,
      ProductID INTEGER NOT NULL,
      CustomerPrice REAL NOT NULL CHECK (CustomerPrice >= 0),
      Currency TEXT NOT NULL DEFAULT 'TRY',
      UpdatedAt TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (CustomerID, ProductID),
      FOREIGN KEY (CustomerID) REFERENCES Customers(CustomerID) ON DELETE CASCADE,
      FOREIGN KEY (ProductID) REFERENCES Products(ProductID) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS Users (
      UserID INTEGER PRIMARY KEY AUTOINCREMENT,
      Username TEXT NOT NULL UNIQUE,
      Email TEXT NOT NULL UNIQUE,
      FullName TEXT NOT NULL,
      PasswordHash TEXT NOT NULL,
      Role TEXT NOT NULL CHECK (Role IN ('customer', 'admin')),
      CustomerID INTEGER,
      IsActive INTEGER NOT NULL DEFAULT 1,
      LastLoginAt TEXT,
      CreatedAt TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (CustomerID) REFERENCES Customers(CustomerID) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS PasswordResets (
      Token TEXT PRIMARY KEY,
      UserID INTEGER NOT NULL,
      ExpiresAt TEXT NOT NULL,
      UsedAt TEXT,
      CreatedAt TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (UserID) REFERENCES Users(UserID) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS Orders (
      OrderID INTEGER PRIMARY KEY AUTOINCREMENT,
      OrderNumber TEXT NOT NULL UNIQUE,
      CustomerID INTEGER NOT NULL,
      UserID INTEGER NOT NULL,
      Status TEXT NOT NULL CHECK (Status IN (
        'Sipariş alındı',
        'Onay bekliyor',
        'Onaylandı',
        'Hazırlanıyor',
        'Kargoya verildi',
        'Tamamlandı',
        'İptal edildi'
      )),
      Subtotal REAL NOT NULL,
      VatTotal REAL NOT NULL,
      GrandTotal REAL NOT NULL,
      OrderNote TEXT,
      CreatedAt TEXT NOT NULL DEFAULT (datetime('now')),
      UpdatedAt TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (CustomerID) REFERENCES Customers(CustomerID),
      FOREIGN KEY (UserID) REFERENCES Users(UserID)
    );

    CREATE TABLE IF NOT EXISTS OrderItems (
      OrderItemID INTEGER PRIMARY KEY AUTOINCREMENT,
      OrderID INTEGER NOT NULL,
      ProductID INTEGER NOT NULL,
      ProductCode TEXT NOT NULL,
      ProductName TEXT NOT NULL,
      Unit TEXT NOT NULL,
      Quantity INTEGER NOT NULL CHECK (Quantity > 0),
      UnitPrice REAL NOT NULL,
      VatRate REAL NOT NULL,
      LineSubtotal REAL NOT NULL,
      LineVat REAL NOT NULL,
      LineTotal REAL NOT NULL,
      FOREIGN KEY (OrderID) REFERENCES Orders(OrderID) ON DELETE CASCADE,
      FOREIGN KEY (ProductID) REFERENCES Products(ProductID)
    );

    CREATE TABLE IF NOT EXISTS AuditLogs (
      LogID INTEGER PRIMARY KEY AUTOINCREMENT,
      UserID INTEGER,
      CustomerID INTEGER,
      Action TEXT NOT NULL,
      EntityType TEXT NOT NULL,
      EntityID TEXT,
      Details TEXT,
      CreatedAt TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_products_code ON Products(ProductCode);
    CREATE INDEX IF NOT EXISTS idx_products_category ON Products(Category);
    CREATE INDEX IF NOT EXISTS idx_orders_customer ON Orders(CustomerID, CreatedAt DESC);
    CREATE INDEX IF NOT EXISTS idx_orders_status ON Orders(Status);
    CREATE INDEX IF NOT EXISTS idx_audit_created ON AuditLogs(CreatedAt DESC);
  `);
}
