"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const ScreenshotHelper = require("../ScreenshotHelper");
const {fakeLog, fakePage, fakeBrowser, JPEG} = require("./helpers");

function setup({browserFactory = () => fakeBrowser(), ...options} = {}) {
    const log = fakeLog();
    const launches = [];
    const browsers = [];
    const helper = new ScreenshotHelper({
        log,
        url: "http://example.invalid",
        chromiumPath: "/fake/chromium",
        launch: async (launchOptions) => {
            launches.push(launchOptions);
            const browser = await browserFactory(launches.length);
            browsers.push(browser);
            return browser;
        },
        ...options
    });
    return {helper, log, launches, browsers};
}

test("takes a screenshot and closes the page", async () => {
    const {helper, browsers} = setup();
    const image = await helper.getScreenshot(800, 600, 1000, 1);
    assert.equal(image, JPEG);
    assert.deepEqual(browsers[0].pages[0].viewport, {width: 800, height: 600});
    assert.equal(browsers[0].pages[0].closed, true);
});

test("concurrent requests share one browser", async () => {
    const {helper, launches, browsers} = setup();
    await Promise.all([
        helper.getScreenshot(800, 600, 1000, 1),
        helper.getScreenshot(800, 600, 1000, 1),
        helper.getScreenshot(800, 600, 1000, 1)
    ]);
    assert.equal(launches.length, 1);
    assert.equal(browsers[0].pages.length, 3);
});

test("passes the launch options to Chromium", async () => {
    const {helper, launches} = setup({ignoreHTTPSErrors: true});
    await helper.getScreenshot(800, 600, 1000, 1);
    assert.equal(launches[0].executablePath, "/fake/chromium");
    assert.equal(launches[0].headless, true);
    assert.equal(launches[0].acceptInsecureCerts, true);
});

test("closes the page when the screenshot fails", async () => {
    const page = fakePage({
        screenshot: async () => {
            throw new Error("target closed");
        }
    });
    const {helper} = setup({browserFactory: () => fakeBrowser({page: () => page})});
    await assert.rejects(helper.getScreenshot(800, 600, 1000, 1), /target closed/);
    assert.equal(page.closed, true);
});

test("a page that does not finish loading still yields a screenshot and a warning", async () => {
    const page = fakePage({
        goto: async () => {
            throw new Error("Navigation timeout of 1000 ms exceeded");
        }
    });
    const {helper, log} = setup({browserFactory: () => fakeBrowser({page: () => page})});
    assert.equal(await helper.getScreenshot(800, 600, 1000, 1), JPEG);
    assert.match(log.messages("warn")[0], /did not finish loading.*Navigation timeout/);
});

test("a failed browser start names the chromiumPath and is retried", async () => {
    const {helper, launches} = setup({
        browserFactory: (attempt) => {
            if (attempt === 1) {
                throw new Error("spawn ENOENT");
            }
            return fakeBrowser();
        }
    });
    await assert.rejects(helper.getScreenshot(800, 600, 1000, 1), /Could not start Chromium at "\/fake\/chromium".*spawn ENOENT/);
    assert.equal(await helper.getScreenshot(800, 600, 1000, 1), JPEG);
    assert.equal(launches.length, 2);
});

test("restarts the browser after it disconnects", async () => {
    const {helper, log, launches, browsers} = setup();
    await helper.getScreenshot(800, 600, 1000, 1);
    browsers[0].emit("disconnected");
    await helper.getScreenshot(800, 600, 1000, 1);
    assert.equal(launches.length, 2);
    assert.match(log.messages("warn")[0], /disconnected unexpectedly/);
});

test("recycles a browser that is older than maxBrowserAgeMs", async () => {
    const {helper, log, launches, browsers} = setup({maxBrowserAgeMs: 1000});
    await helper.getScreenshot(800, 600, 1000, 1);
    helper.browserOpenedAt = Date.now() - 2000;
    await helper.getScreenshot(800, 600, 1000, 1);
    assert.equal(launches.length, 2);
    assert.equal(browsers[0].closed, true);
    assert.deepEqual(log.messages("warn"), [], "an intended restart is not reported as a disconnect");
});

test("maxBrowserAgeMs 0 never recycles the browser", async () => {
    const {helper, launches} = setup({maxBrowserAgeMs: 0});
    await helper.getScreenshot(800, 600, 1000, 1);
    helper.browserOpenedAt = 1;
    await helper.getScreenshot(800, 600, 1000, 1);
    assert.equal(launches.length, 1);
});

test("close shuts the browser down", async () => {
    const {helper, browsers} = setup();
    await helper.getScreenshot(800, 600, 1000, 1);
    await helper.close();
    assert.equal(browsers[0].closed, true);
});

test("returns the screenshot as a Buffer even when Puppeteer hands back a Uint8Array", async () => {
    const page = fakePage({screenshot: async () => new Uint8Array([0xff, 0xd8, 0xff, 0xd9])});
    const {helper} = setup({browserFactory: () => fakeBrowser({page: () => page})});
    const image = await helper.getScreenshot(800, 600, 1000, 1);
    assert.equal(Buffer.isBuffer(image), true);
    assert.deepEqual(image, JPEG);
});
