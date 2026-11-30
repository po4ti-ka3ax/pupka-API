-- seed_stock.sql — остатки для базы РАЗРАБОТКИ (ЛР13). На продакшене не применять: там остатки задают фермеры.
UPDATE products SET stock = 20 WHERE stock = 0;
