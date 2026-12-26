import { test } from "node:test";
import assert from "node:assert/strict";
import { projectionWriter } from "./writer.ts";
const url = (role, password) =>
  "postgresql://outpost_showcase_" +
  role +
  ":" +
  password +
  "@fixture.neon.tech/outpost_showcase";
const fixture = {
  DATABASE_URL: url("app", "a"),
  POSTFORGE_DATABASE_URL: url("publisher", "b"),
  READER_WRITER_URL: url("writer", "c"),
};
test("distinct roles, database and primary required without opening sockets", () => {
  assert.equal(projectionWriter(fixture), fixture.READER_WRITER_URL);
  const w = fixture.READER_WRITER_URL;
  for (const value of [
    undefined,
    fixture.DATABASE_URL,
    fixture.POSTFORGE_DATABASE_URL,
    url("writer", "%62"),
    w + "?options=unsafe",
    w.replace("fixture", "other"),
    w.replace("fixture", "fixture-pooler"),
    w.replace("/outpost_showcase", "/other"),
  ]) {
    assert.throws(() =>
      projectionWriter({ ...fixture, READER_WRITER_URL: value }),
    );
  }
});
test("comparison accepts strict TLS options on existing clients only", () => {
  for (const key of ["DATABASE_URL","POSTFORGE_DATABASE_URL"]) {
    const base = fixture[key];
    assert.equal(projectionWriter({...fixture,[key]:base+"?sslmode=require&channel_binding=require"}),fixture.READER_WRITER_URL);
    for(const suffix of ["?sslmode=disable","?options=unsafe","?channel_binding=disable","?sslmode=require&sslmode=verify-full"]){
      assert.throws(()=>projectionWriter({...fixture,[key]:base+suffix}));
    }
  }
});
