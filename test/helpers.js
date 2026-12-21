"use strict";

const path = require("node:path");
const {EventEmitter} = require("node:events");

/** Homebridge 1 ships its code in lib/, Homebridge 2 in dist/. */
function loadHomebridgeApi() {
    const root = path.join(__dirname, "..", "node_modules", "homebridge");
    for (const dir of ["dist", "lib"]) {
        try {
            const {HomebridgeAPI} = require(path.join(root, dir, "api.js"));
            return new HomebridgeAPI();
        } catch (error) {
            if (error.code !== "MODULE_NOT_FOUND") {
                throw error;
            }
        }
    }
    throw new Error("homebridge is not installed");
}

/** Logger that records every line, shaped like the Homebridge logger. */
function fakeLog() {
    const lines = [];
    const record = (level) => (message) => lines.push({level, message});
    return {
        lines,
        info: record("info"),
        warn: record("warn"),
        error: record("error"),
        debug: record("debug"),
        messages: (level) => lines.filter((line) => line.level === level).map((line) => line.message)
    };
}

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);

function fakePage(overrides = {}) {
    const page = {
        closed: false,
        viewport: undefined,
        setViewport: async (viewport) => {
            page.viewport = viewport;
        },
        goto: async () => {},
        reload: async () => {},
        addScriptTag: async () => {},
        screenshot: async () => JPEG,
        close: async () => {
            page.closed = true;
        },
        ...overrides
    };
    return page;
}

function fakeBrowser({page = () => fakePage()} = {}) {
    const browser = new EventEmitter();
    browser.pages = [];
    browser.closed = false;
    browser.newPage = async () => {
        const created = page();
        browser.pages.push(created);
        return created;
    };
    browser.close = async () => {
        browser.closed = true;
    };
    browser.process = () => undefined;
    return browser;
}

module.exports = {loadHomebridgeApi, fakeLog, fakePage, fakeBrowser, JPEG};
