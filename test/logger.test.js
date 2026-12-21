"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {createLogger, describeError} = require("../Logger");
const {fakeLog} = require("./helpers");

test("prefixes every line with the camera name", () => {
    const log = fakeLog();
    const logger = createLogger(log, {prefix: "Front door"});
    logger.info("a");
    logger.warn("b");
    logger.error("c");
    logger.debug("d");
    assert.deepEqual(log.lines, [
        {level: "info", message: "[Front door] a"},
        {level: "warn", message: "[Front door] b"},
        {level: "error", message: "[Front door] c"},
        {level: "debug", message: "[Front door] d"}
    ]);
});

test("debug option prints debug lines at info level", () => {
    const log = fakeLog();
    createLogger(log, {prefix: "Cam", debug: true}).debug("details");
    assert.deepEqual(log.lines, [{level: "info", message: "[Cam] details"}]);
});

test("describeError handles errors and other thrown values", () => {
    assert.equal(describeError(new Error("boom")), "boom");
    assert.equal(describeError("plain"), "plain");
});
