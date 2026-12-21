"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const {once} = require("node:events");
const CameraServer = require("../CameraServer");
const {fakeLog, fakePage, JPEG} = require("./helpers");

async function setup(t, helperOverrides = {}) {
    const log = fakeLog();
    const pages = [];
    const screenshotHelper = {
        getPage: async () => {
            const page = fakePage();
            pages.push(page);
            return page;
        },
        getScreenshot: async () => JPEG,
        makeScreenshot: async () => JPEG,
        refresh: async () => {},
        closePage: async (page) => page.close(),
        close: async () => {},
        ...helperOverrides
    };
    // A long interval keeps the timer out of the way, tests call captureFrame themselves.
    const server = new CameraServer({url: "http://example.invalid", livePort: 0, liveSnapshotInterval: 3600000}, log, {screenshotHelper});
    t.after(() => server.close());
    await once(server.server, "listening");
    return {server, log, pages, port: server.server.address().port};
}

function get(port, path) {
    return new Promise((resolve, reject) => {
        http.get({port, path, agent: false}, resolve).on("error", reject);
    });
}

/** Reads the multipart response until a JPEG frame has arrived. */
async function readFrame(res) {
    let received = Buffer.alloc(0);
    for await (const chunk of res) {
        received = Buffer.concat([received, chunk]);
        if (received.includes(JPEG)) {
            res.destroy();
            return received;
        }
    }
    throw new Error("response ended without a JPEG frame");
}

/** Opens the stream. The response headers only arrive together with the first frame. */
async function openStream(server, port) {
    const response = get(port, "/");
    while (server.clients.size === 0) {
        await new Promise((resolve) => setTimeout(resolve, 5));
    }
    // Wrapped in an object, otherwise the async function would wait for the response itself.
    return {response};
}

test("GET /still answers with one JPEG frame", async (t) => {
    const {port} = await setup(t);
    const res = await get(port, "/still");
    assert.equal(res.statusCode, 200);
    assert.match(res.headers["content-type"], /multipart\/x-mixed-replace/);
    assert.ok((await readFrame(res)).includes(JPEG));
});

test("GET /still answers 500 and logs an error when the screenshot fails", async (t) => {
    const {port, log} = await setup(t, {
        getScreenshot: async () => {
            throw new Error("no browser");
        }
    });
    const res = await get(port, "/still");
    res.resume();
    assert.equal(res.statusCode, 500);
    assert.deepEqual(log.messages("error"), ["Still image failed: no browser"]);
});

test("stream clients receive captured frames", async (t) => {
    const {server, port} = await setup(t);
    const {response} = await openStream(server, port);
    await server.captureFrame();
    assert.ok((await readFrame(await response)).includes(JPEG));
});

test("no frames are captured without clients", async (t) => {
    let screenshots = 0;
    const {server} = await setup(t, {
        makeScreenshot: async () => {
            screenshots += 1;
            return JPEG;
        }
    });
    await server.captureFrame();
    assert.equal(screenshots, 0);
});

test("a failing page is reopened and the outage is logged once", async (t) => {
    let fail = true;
    const {server, port, log, pages} = await setup(t, {
        makeScreenshot: async () => {
            if (fail) {
                throw new Error("target closed");
            }
            return JPEG;
        }
    });
    const {response} = await openStream(server, port);
    await server.captureFrame();
    await server.captureFrame();
    assert.deepEqual(log.messages("warn"), ["Live stream frame failed, reopening the page: target closed"]);
    assert.equal(pages[0].closed, true);

    fail = false;
    await server.captureFrame();
    assert.ok((await readFrame(await response)).includes(JPEG));
    assert.ok(pages.length >= 2, "a new page was opened");
    assert.ok(log.messages("info").includes("Live stream recovered"));
});
