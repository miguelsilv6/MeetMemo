-- The Osmocom TAC database is no longer used: handsets are looked up online
-- (services/imei.py). Its table, from 016, goes.
--
-- Idempotent on purpose: the application also executes this file at startup.

DROP TABLE IF EXISTS tac_database;
