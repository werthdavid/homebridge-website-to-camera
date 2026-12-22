"use strict";

const fs = require("node:fs/promises");
const puppeteer = require("puppeteer-core");
const {describeError} = require("./Logger");

const DEFAULT_CHROMIUM_PATH = "/usr/bin/chromium-browser";
const DEFAULT_MAX_BROWSER_AGE_MS = 5 * 60 * 1000;
const BROWSER_CLOSE_TIMEOUT_MS = 5000;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Owns one headless Chromium instance and takes screenshots of one URL.
 *
 * The browser is started on first use, shared by concurrent requests and
 * restarted when it gets older than `maxBrowserAgeMs` (0 disables this) or
 * when it disconnects.
 */
class ScreenshotHelper {
    constructor({
        log,
        url,
        chromiumPath = DEFAULT_CHROMIUM_PATH,
        ignoreHTTPSErrors = false,
        jsFile,
        maxBrowserAgeMs = DEFAULT_MAX_BROWSER_AGE_MS,
        launch = (options) => puppeteer.launch(options)
    }) {
        this.log = log;
        this.url = url;
        this.chromiumPath = chromiumPath || DEFAULT_CHROMIUM_PATH;
        this.ignoreHTTPSErrors = ignoreHTTPSErrors === true || ignoreHTTPSErrors === "true";
        this.jsFile = jsFile;
        this.maxBrowserAgeMs = maxBrowserAgeMs;
        this.launch = launch;

        this.browserPromise = undefined;
        this.browserOpenedAt = 0;
        this.screenshotsInFlight = 0;
        this.closingBrowsers = new WeakSet();
    }

    /** Opens the page, takes one screenshot and closes the page again. */
    async getScreenshot(width, height, networkTimeout, renderTimeout) {
        this.screenshotsInFlight += 1;
        try {
            const page = await this.getPage(width, height, networkTimeout, renderTimeout);
            try {
                return await this.makeScreenshot(page);
            } finally {
                await this.closePage(page);
            }
        } finally {
            this.screenshotsInFlight -= 1;
        }
    }

    /** Opens the configured URL in a new page. The caller has to close the page. */
    async getPage(width, height, networkTimeout, renderTimeout) {
        const browser = await this._getBrowser();
        const page = await browser.newPage();
        try {
            this.log.debug(`Opening ${this.url} at ${width}x${height}`);
            await page.setViewport({width, height});
            try {
                await page.goto(this.url, {waitUntil: "networkidle2", timeout: networkTimeout});
            } catch (error) {
                this.log.warn(`Page did not finish loading, the screenshot may be incomplete: ${describeError(error)}`);
            }
            await sleep(renderTimeout);
            if (this.jsFile) {
                try {
                    await this.addJs(page, this.jsFile);
                } catch (error) {
                    this.log.warn(`Could not inject ${this.jsFile}: ${describeError(error)}`);
                }
            }
            return page;
        } catch (error) {
            await this.closePage(page);
            throw error;
        }
    }

    async makeScreenshot(page) {
        // Puppeteer returns a plain Uint8Array; HAP and the MJPEG server work with Buffers.
        const image = await page.screenshot({type: "jpeg"});
        return Buffer.isBuffer(image) ? image : Buffer.from(image.buffer, image.byteOffset, image.byteLength);
    }

    async refresh(page, networkTimeout) {
        await page.reload({waitUntil: "networkidle2", timeout: networkTimeout});
    }

    async addJs(page, jsFile) {
        const content = await fs.readFile(jsFile, "utf8");
        await page.addScriptTag({content});
    }

    async closePage(page) {
        try {
            await page.close();
        } catch (error) {
            this.log.debug(`Could not close page: ${describeError(error)}`);
        }
    }

    /** Shuts the browser down. It is started again on the next request. */
    async close() {
        const browserPromise = this.browserPromise;
        this.browserPromise = undefined;
        if (!browserPromise) {
            return;
        }
        const browser = await browserPromise.catch(() => undefined);
        if (browser) {
            await this._closeBrowser(browser);
        }
    }

    async _getBrowser() {
        const tooOld = this.maxBrowserAgeMs > 0 && Date.now() - this.browserOpenedAt > this.maxBrowserAgeMs;
        // Only recycle while idle (this call is the one screenshot in flight), otherwise
        // a screenshot that is still running would lose its browser.
        if (this.browserPromise && tooOld && this.screenshotsInFlight <= 1) {
            this.log.debug("Restarting Chromium to free memory");
            await this.close();
        }
        if (!this.browserPromise) {
            const browserPromise = this._launchBrowser();
            this.browserPromise = browserPromise;
            this.browserOpenedAt = Date.now();
            browserPromise.catch(() => {
                // Let the next request try again instead of caching the failure.
                if (this.browserPromise === browserPromise) {
                    this.browserPromise = undefined;
                }
            });
        }
        return this.browserPromise;
    }

    async _launchBrowser() {
        this.log.info(`Starting Chromium (${this.chromiumPath})`);
        const isRoot = typeof process.getuid === "function" && process.getuid() === 0;
        let browser;
        try {
            browser = await this.launch({
                executablePath: this.chromiumPath,
                headless: true,
                acceptInsecureCerts: this.ignoreHTTPSErrors,
                args: isRoot ? ["--no-sandbox"] : []
            });
        } catch (error) {
            throw new Error(
                `Could not start Chromium at "${this.chromiumPath}" (check the "chromiumPath" setting): ${describeError(error)}`,
                {cause: error}
            );
        }
        const browserPromise = this.browserPromise;
        browser.on("disconnected", () => {
            if (this.closingBrowsers.has(browser)) {
                return;
            }
            this.log.warn("Chromium disconnected unexpectedly, it will be restarted on the next request");
            if (this.browserPromise === browserPromise) {
                this.browserPromise = undefined;
            }
        });
        this.log.debug("Chromium started");
        return browser;
    }

    async _closeBrowser(browser) {
        this.closingBrowsers.add(browser);
        this.log.debug("Shutting down Chromium");
        let timer;
        const timedOut = new Promise((resolve) => {
            timer = setTimeout(() => resolve("timeout"), BROWSER_CLOSE_TIMEOUT_MS);
        });
        const closed = browser.close().then(
            () => "closed",
            (error) => {
                this.log.warn(`Error closing Chromium: ${describeError(error)}`);
                return "error";
            }
        );
        const result = await Promise.race([closed, timedOut]);
        clearTimeout(timer);
        if (result !== "closed") {
            this.log.warn("Chromium did not shut down cleanly, killing the process");
            const child = typeof browser.process === "function" ? browser.process() : undefined;
            if (child) {
                child.kill("SIGKILL");
            }
        }
    }
}

module.exports = ScreenshotHelper;
