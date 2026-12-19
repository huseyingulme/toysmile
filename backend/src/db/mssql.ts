import sql from 'mssql';

let poolPromise: Promise<sql.ConnectionPool> | null = null;
let schemaReady = false;

/**
 * Bağlantı bilgisi MSSQL_CONNECTION_STRING'den okunur.
 * Varsayılan: SQL Server'a tedious (saf JS) sürücüsüyle bağlanılır —
 * msnodesqlv8 gibi yerel ODBC derlemesi gerektirmez, bu yüzden Linux/Vercel
 * ortamında da sorunsuz kurulur.
 *
 * Format: Server=host,port;Database=db;User Id=user;Password=pass;Encrypt=true
 */
export function getConnectionString(): string {
  return (
    process.env.MSSQL_CONNECTION_STRING ||
    'Server=posserver\\SQLEXPRESS;Database=MikroDesktop_2021;Trusted_Connection=yes;TrustServerCertificate=yes;'
  );
}

/**
 * Sunucusuz ortamda (Vercel / Lambda) MSSQL_CONNECTION_STRING tanımlı değilse
 * bağlantı kurmaya hiç çalışmayız: yerel varsayılan "posserver" adı bulut
 * ortamda çözülemez ve her istek 500 dönerdi.
 */
export function hasExplicitConnectionString(): boolean {
  return Boolean((process.env.MSSQL_CONNECTION_STRING || '').trim());
}

export class ConnectionConfigError extends Error {
  code = 'MSSQL_CONNECTION_STRING_MISSING';
  constructor() {
    super(
      'MSSQL_CONNECTION_STRING tanımlı değil. Vercel ortam değişkenlerine SQL Server bağlantı cümlesini ekleyin.',
    );
  }
}

function buildConfig(): sql.config {
  const raw = getConnectionString();
  const parsed = parseConnectionString(raw);
  return {
    ...parsed,
    requestTimeout: 60000,
    pool: { max: 15, min: 1, idleTimeoutMillis: 30000 },
  } as sql.config;
}

/** "Key=Value;Key2=Value2" biçimini tedious config nesnesine çevirir. */
function parseConnectionString(raw: string): Record<string, unknown> {
  const parts = raw
    .split(';')
    .map((p) => p.trim())
    .filter(Boolean);
  const map: Record<string, string> = {};
  for (const part of parts) {
    const i = part.indexOf('=');
    if (i > 0) map[part.slice(0, i).trim().toLowerCase()] = part.slice(i + 1).trim();
  }
  const server = map['server'] || map['data source'] || 'localhost';
  // "host\INSTANCE" veya "host,port"
  const [hostPart, instancePart] = server.split('\\');
  const [host, portPart] = (hostPart || '').split(',');
  const cfg: Record<string, unknown> = {
    server: host || 'localhost',
    database: map['database'] || map['initial catalog'] || 'master',
    user: map['user id'] || map['uid'] || map['user'] || undefined,
    password: map['password'] || map['pwd'] || undefined,
    options: {
      encrypt: (map['encrypt'] || '').toLowerCase() === 'true',
      trustServerCertificate:
        (map['trustservercertificate'] || '').toLowerCase() === 'true' ||
        (map['trustservercertificate'] || '').toLowerCase() === 'yes',
      enableArithAbort: true,
      ...(instancePart ? { instanceName: instancePart } : {}),
    },
  };
  if (portPart) cfg.port = Number(portPart);
  return cfg;
}

export async function getPool(): Promise<sql.ConnectionPool> {
  if (!hasExplicitConnectionString()) {
    const isServerless = Boolean(process.env.VERCEL) || Boolean(process.env.AWS_LAMBDA_FUNCTION_NAME);
    if (isServerless) throw new ConnectionConfigError();
  }
  if (!poolPromise) {
    const pool = new sql.ConnectionPool(buildConfig());

    poolPromise = pool.connect().catch((err) => {
      poolPromise = null;
      // Anlaşılır mesaj: host adı bulunamazsa (posserver gibi yerel adlar
      // bulut ortamında çözülmez) kullanıcıya doğrudan ortam değişkenini işaret et.
      const code = (err as { code?: string })?.code;
      if (code === 'EINSTLOOKUP' || code === 'ENOTFOUND' || code === 'EBUSY') {
        throw new ConnectionConfigError();
      }
      throw err;
    });
  }

  const connected = await poolPromise;
  if (!schemaReady) {
    await ensureB2BSchema(connected);
    schemaReady = true;
  }
  return connected;
}

export async function closePool(): Promise<void> {
  if (poolPromise) {
    const pool = await poolPromise;
    await pool.close();
    poolPromise = null;
    schemaReady = false;
  }
}

export async function ensureB2BSchema(pool: sql.ConnectionPool): Promise<void> {
  // Her DDL ifadesi tek başına çalıştırılır: SQL Server "CREATE TABLE ... DEFAULT" gibi
  // ifadeleri aynı batch içinde takip eden IF bloklarıyla birlikte ayrıştıramıyor.
  const statements: string[] = [
    `IF OBJECT_ID('dbo.B2B_CustomerSettings', 'U') IS NULL
    BEGIN
      CREATE TABLE dbo.B2B_CustomerSettings (
        CustomerCode NVARCHAR(50) NOT NULL PRIMARY KEY,
        PriceListNo INT NULL,
        B2BActive BIT NOT NULL DEFAULT 1,
        UpdatedAt DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
      );
    END;`,
    `IF OBJECT_ID('dbo.B2B_ProductSettings', 'U') IS NULL
    BEGIN
      CREATE TABLE dbo.B2B_ProductSettings (
        ProductCode NVARCHAR(50) NOT NULL PRIMARY KEY,
        B2BActive BIT NOT NULL DEFAULT 1,
        StockAdjustment INT NOT NULL DEFAULT 0,
        UpdatedAt DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
      );
    END;`,
    `IF OBJECT_ID('dbo.B2B_CustomerPrices', 'U') IS NULL
    BEGIN
      CREATE TABLE dbo.B2B_CustomerPrices (
        CustomerCode NVARCHAR(50) NOT NULL,
        ProductCode NVARCHAR(50) NOT NULL,
        CustomerPrice DECIMAL(18, 2) NOT NULL CHECK (CustomerPrice >= 0),
        Currency NVARCHAR(10) NOT NULL DEFAULT 'TRY',
        UpdatedAt DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        CONSTRAINT PK_B2B_CustomerPrices PRIMARY KEY (CustomerCode, ProductCode)
      );
    END;`,
    `IF OBJECT_ID('dbo.B2B_Users', 'U') IS NULL
    BEGIN
      CREATE TABLE dbo.B2B_Users (
        UserID INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
        Username NVARCHAR(100) NOT NULL UNIQUE,
        Email NVARCHAR(150) NOT NULL UNIQUE,
        FullName NVARCHAR(200) NOT NULL,
        PasswordHash NVARCHAR(300) NOT NULL,
        Role NVARCHAR(20) NOT NULL CHECK (Role IN ('customer', 'admin')),
        CustomerCode NVARCHAR(50) NULL,
        IsActive BIT NOT NULL DEFAULT 1,
        LastLoginAt DATETIME2 NULL,
        CreatedAt DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
      );
    END;`,
    `IF OBJECT_ID('dbo.B2B_PasswordResets', 'U') IS NULL
    BEGIN
      CREATE TABLE dbo.B2B_PasswordResets (
        Token NVARCHAR(100) NOT NULL PRIMARY KEY,
        UserID INT NOT NULL,
        ExpiresAt DATETIME2 NOT NULL,
        UsedAt DATETIME2 NULL,
        CreatedAt DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        CONSTRAINT FK_B2B_PasswordResets_User FOREIGN KEY (UserID) REFERENCES dbo.B2B_Users(UserID) ON DELETE CASCADE
      );
    END;`,
    `IF OBJECT_ID('dbo.B2B_Orders', 'U') IS NULL
    BEGIN
      CREATE TABLE dbo.B2B_Orders (
        OrderID INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
        OrderNumber NVARCHAR(50) NOT NULL UNIQUE,
        CustomerCode NVARCHAR(50) NOT NULL,
        CustomerName NVARCHAR(250) NOT NULL,
        UserID INT NOT NULL,
        Status NVARCHAR(40) NOT NULL CHECK (Status IN (
          N'Sipariş alındı',
          N'Onay bekliyor',
          N'Onaylandı',
          N'Hazırlanıyor',
          N'Kargoya verildi',
          N'Tamamlandı',
          N'İptal edildi'
        )),
        Subtotal DECIMAL(18, 2) NOT NULL,
        VatTotal DECIMAL(18, 2) NOT NULL,
        GrandTotal DECIMAL(18, 2) NOT NULL,
        OrderNote NVARCHAR(1000) NULL,
        CreatedAt DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        UpdatedAt DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        CONSTRAINT FK_B2B_Orders_User FOREIGN KEY (UserID) REFERENCES dbo.B2B_Users(UserID)
      );
      CREATE INDEX IX_B2B_Orders_Customer ON dbo.B2B_Orders(CustomerCode, OrderID DESC);
      CREATE INDEX IX_B2B_Orders_Status ON dbo.B2B_Orders(Status);
    END;`,
    `IF OBJECT_ID('dbo.B2B_OrderItems', 'U') IS NULL
    BEGIN
      CREATE TABLE dbo.B2B_OrderItems (
        OrderItemID INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
        OrderID INT NOT NULL,
        ProductCode NVARCHAR(50) NOT NULL,
        ProductName NVARCHAR(250) NOT NULL,
        Unit NVARCHAR(30) NOT NULL,
        Quantity INT NOT NULL CHECK (Quantity > 0),
        UnitPrice DECIMAL(18, 2) NOT NULL,
        VatRate DECIMAL(5, 2) NOT NULL,
        LineSubtotal DECIMAL(18, 2) NOT NULL,
        LineVat DECIMAL(18, 2) NOT NULL,
        LineTotal DECIMAL(18, 2) NOT NULL,
        CONSTRAINT FK_B2B_OrderItems_Order FOREIGN KEY (OrderID) REFERENCES dbo.B2B_Orders(OrderID) ON DELETE CASCADE
      );
      CREATE INDEX IX_B2B_OrderItems_Product ON dbo.B2B_OrderItems(ProductCode);
    END;`,
    `IF OBJECT_ID('dbo.B2B_AuditLogs', 'U') IS NULL
    BEGIN
      CREATE TABLE dbo.B2B_AuditLogs (
        LogID INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
        UserID INT NULL,
        CustomerCode NVARCHAR(50) NULL,
        Action NVARCHAR(80) NOT NULL,
        EntityType NVARCHAR(80) NOT NULL,
        EntityID NVARCHAR(100) NULL,
        Details NVARCHAR(1000) NULL,
        CreatedAt DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
      );
      CREATE INDEX IX_B2B_AuditLogs_CreatedAt ON dbo.B2B_AuditLogs(LogID DESC);
    END;`,
    `IF OBJECT_ID('dbo.B2B_ProductImages', 'U') IS NULL
    BEGIN
      CREATE TABLE dbo.B2B_ProductImages (
        ProductCode NVARCHAR(50) NOT NULL PRIMARY KEY,
        Barcode NVARCHAR(60) NULL,
        LocalFilename NVARCHAR(200) NULL,
        SourceUrl NVARCHAR(1000) NULL,
        IsManual BIT NOT NULL DEFAULT 0,
        Status NVARCHAR(20) NOT NULL DEFAULT 'pending',
        UpdatedAt DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
      );
    END;`,
    `IF COL_LENGTH('dbo.B2B_ProductImages', 'IsManual') IS NULL
    BEGIN
      ALTER TABLE dbo.B2B_ProductImages ADD IsManual BIT NOT NULL DEFAULT 0;
    END;`,
    `IF OBJECT_ID('dbo.B2B_ProductTaxonomy', 'U') IS NULL
    BEGIN
      CREATE TABLE dbo.B2B_ProductTaxonomy (
        ProductCode NVARCHAR(50) NOT NULL PRIMARY KEY,
        AutoCategory NVARCHAR(100) NOT NULL,
        AutoBrand NVARCHAR(100) NOT NULL,
        UpdatedAt DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
      );
      CREATE INDEX IX_B2B_ProductTaxonomy_Cat ON dbo.B2B_ProductTaxonomy(AutoCategory);
      CREATE INDEX IX_B2B_ProductTaxonomy_Brand ON dbo.B2B_ProductTaxonomy(AutoBrand);
    END;`,
    // B2B kategorileri: Mikro STOK_KATEGORILERI tablosundan beslenir, yönetici düzenleyebilir.
    `IF OBJECT_ID('dbo.B2B_Categories', 'U') IS NULL
    BEGIN
      CREATE TABLE dbo.B2B_Categories (
        CategoryID INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
        Name NVARCHAR(150) NOT NULL UNIQUE,
        Slug NVARCHAR(150) NOT NULL,
        SortOrder INT NOT NULL DEFAULT 100,
        IsActive BIT NOT NULL DEFAULT 1,
        CreatedAt DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        UpdatedAt DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
      );
    END;`,
    `IF OBJECT_ID('dbo.B2B_ProductCategoryMap', 'U') IS NULL
    BEGIN
      CREATE TABLE dbo.B2B_ProductCategoryMap (
        ProductCode NVARCHAR(50) NOT NULL,
        CategoryID INT NOT NULL,
        IsManual BIT NOT NULL DEFAULT 0,
        UpdatedAt DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        CONSTRAINT PK_B2B_ProductCategoryMap PRIMARY KEY (ProductCode),
        CONSTRAINT FK_B2B_ProductCategoryMap_Category FOREIGN KEY (CategoryID) REFERENCES dbo.B2B_Categories(CategoryID)
      );
    END;`,
    `IF COL_LENGTH('dbo.B2B_OrderItems', 'Barcode') IS NULL
    BEGIN
      ALTER TABLE dbo.B2B_OrderItems ADD Barcode NVARCHAR(60) NULL;
    END;`,
    `IF COL_LENGTH('dbo.B2B_ProductSettings', 'InactiveReason') IS NULL
    BEGIN
      ALTER TABLE dbo.B2B_ProductSettings ADD InactiveReason NVARCHAR(300) NULL;
    END;`,
    // Header duyuruları / kampanya şeridi
    `IF OBJECT_ID('dbo.B2B_Announcements', 'U') IS NULL
    BEGIN
      CREATE TABLE dbo.B2B_Announcements (
        AnnouncementID INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
        Message NVARCHAR(300) NOT NULL,
        LinkUrl NVARCHAR(500) NULL,
        LinkLabel NVARCHAR(80) NULL,
        Tone NVARCHAR(20) NOT NULL DEFAULT 'dark',
        IsActive BIT NOT NULL DEFAULT 1,
        SortOrder INT NOT NULL DEFAULT 100,
        StartsAt DATETIME2 NULL,
        EndsAt DATETIME2 NULL,
        CreatedAt DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        UpdatedAt DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
      );
    END;`,
    `IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID('dbo.B2B_Announcements') AND name = 'ImageUrl')
    BEGIN
      ALTER TABLE dbo.B2B_Announcements ADD ImageUrl NVARCHAR(500) NULL;
    END;`,
    `IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID('dbo.B2B_Announcements') AND name = 'Title')
    BEGIN
      ALTER TABLE dbo.B2B_Announcements ADD Title NVARCHAR(150) NULL;
    END;`,
    `IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID('dbo.B2B_Announcements') AND name = 'ButtonText')
    BEGIN
      ALTER TABLE dbo.B2B_Announcements ADD ButtonText NVARCHAR(60) NULL;
    END;`,
    // Duyuru görselleri dosyadan base64 olarak kaydedilebiliyor → NVARCHAR(MAX) olmalı
    `IF EXISTS (
       SELECT 1 FROM sys.columns
       WHERE object_id = OBJECT_ID('dbo.B2B_Announcements')
         AND name = 'ImageUrl'
         AND max_length <> -1
     )
     BEGIN
       ALTER TABLE dbo.B2B_Announcements ALTER COLUMN ImageUrl NVARCHAR(MAX) NULL;
     END;`,
    `IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_B2B_Announcements_Active')
    BEGIN
      CREATE INDEX IX_B2B_Announcements_Active ON dbo.B2B_Announcements(IsActive, SortOrder);
    END;`,
    // Ürün bazlı elle marka ataması (boşsa otomatik marka kullanılır)
    `IF OBJECT_ID('dbo.B2B_ProductBrand', 'U') IS NULL
    BEGIN
      CREATE TABLE dbo.B2B_ProductBrand (
        ProductCode NVARCHAR(50) NOT NULL PRIMARY KEY,
        Brand NVARCHAR(100) NOT NULL,
        IsManual BIT NOT NULL DEFAULT 1,
        UpdatedAt DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
      );
    END;`,
    `IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_B2B_ProductBrand_Brand')
    BEGIN
      CREATE INDEX IX_B2B_ProductBrand_Brand ON dbo.B2B_ProductBrand(Brand);
    END;`,
    `IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_B2B_ProductCategoryMap_Cat')
    BEGIN
      CREATE INDEX IX_B2B_ProductCategoryMap_Cat ON dbo.B2B_ProductCategoryMap(CategoryID);
    END;`,
  ];

  for (const statement of statements) {
    await pool.request().query(statement);
  }
}

export { sql };
