import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { pool } from "./db.js";
import { createApiRouter } from "./routes.js";

test("updates a user's supported default speech language", async () => {
  const originalQuery = pool.query;
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.authenticatedUser = {
      id: 1,
      user_id: "@alice",
      name: "Alice",
      default_language: "en-IN",
    };
    next();
  });
  app.use("/api", createApiRouter({ isOnline: () => true }));
  const server = app.listen(0);

  pool.query = async (query, params) => {
    assert.match(query, /UPDATE users SET default_language/);
    assert.deepEqual(params, ["hi-IN", 1]);
    return {
      rowCount: 1,
      rows: [{ id: 1, user_id: "@alice", name: "Alice", default_language: "hi-IN" }],
    };
  };

  try {
    await new Promise((resolve) => server.once("listening", resolve));
    const url = `http://127.0.0.1:${server.address().port}/api/me`;
    const invalid = await fetch(url, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ defaultLanguage: "Klingon" }),
    });
    assert.equal(invalid.status, 400);

    const response = await fetch(url, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ defaultLanguage: "hi-IN" }),
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      user: {
        userId: "@alice",
        name: "Alice",
        online: true,
        defaultLanguage: "hi-IN",
      },
    });
  } finally {
    pool.query = originalQuery;
    await new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
  }
});
