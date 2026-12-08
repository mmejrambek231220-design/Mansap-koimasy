-- Сервер мен MansapKompasy дерекқорының байланысын көрсету (курстық жұмыс, 4.4-бөлім)
SET NOCOUNT ON;
SELECT @@SERVERNAME AS Server, DB_NAME() AS DatabaseName, CAST(SERVERPROPERTY('ProductVersion') AS varchar(20)) AS Version;
SELECT t.name AS TableName, SUM(p.rows) AS RowsCount
FROM sys.tables t JOIN sys.partitions p ON p.object_id = t.object_id AND p.index_id IN (0, 1)
GROUP BY t.name ORDER BY t.name;
-- Python (0), Машиналық оқыту (6), Қолмен деректер енгізу (19) дағдыларына жұмыс берушілер дауысы
SELECT r.SkillId, SUM(CASE WHEN r.Trend = 1 THEN 1 ELSE 0 END) AS Up, SUM(CASE WHEN r.Trend = 0 THEN 1 ELSE 0 END) AS Same,
       SUM(CASE WHEN r.Trend = -1 THEN 1 ELSE 0 END) AS Down, COUNT(*) AS n
FROM dbo.EmployerSkillRatings r WHERE r.SkillId IN (0, 6, 19) GROUP BY r.SkillId ORDER BY r.SkillId;
