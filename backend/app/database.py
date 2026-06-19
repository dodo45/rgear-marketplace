"""Database connection pool and transaction helpers."""

from __future__ import annotations

import os
from contextlib import contextmanager
from typing import Generator, Iterator

from psycopg import Connection
from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool

_pool: ConnectionPool | None = None

DEFAULT_DATABASE_URL = "postgresql://regear:regear@localhost:5432/regear"


def get_database_url() -> str:
    return os.getenv("DATABASE_URL", DEFAULT_DATABASE_URL)


def init_pool(database_url: str | None = None) -> ConnectionPool:
    global _pool
    if _pool is None:
        _pool = ConnectionPool(
            conninfo=database_url or get_database_url(),
            min_size=1,
            max_size=10,
            kwargs={"row_factory": dict_row},
        )
    return _pool


def close_pool() -> None:
    global _pool
    if _pool is not None:
        _pool.close()
        _pool = None


def get_pool() -> ConnectionPool:
    if _pool is None:
        return init_pool()
    return _pool


@contextmanager
def db_connection() -> Generator[Connection, None, None]:
    pool = get_pool()
    with pool.connection() as conn:
        yield conn


@contextmanager
def db_transaction() -> Generator[Connection, None, None]:
    with db_connection() as conn:
        with conn.transaction():
            yield conn
