"use strict";

const http = require("node:http");
const mjpegServer = require("mjpeg-server");
const ScreenshotHelper = require("./ScreenshotHelper");
const {describeError} = require("./Logger");

const LIVE_WIDTH = 1920;
const LIVE_HEIGHT = 1080;
const DEFAULT_PORT = 8554;
const DEFAULT_SNAPSHOT_INTERVAL_MS = 1000;
const DEFAULT_NETWORK_TIMEOUT_MS = 10000;
const DEFAULT_RENDER_TIMEOUT_MS = 1;

/**
 * Live mode: serves the website as an MJPEG stream over HTTP, for use with
 * homebridge-camera-ffmpeg.
 *
 *   GET /        MJPEG stream, one frame per `liveSnapshotInterval`
 *   GET /still   a single frame
 */
class CameraServer {
    constructor(conf, log, {screenshotHelper} = {}) {
        this.conf = conf;
        this.log = log;
        this.networkTimeout = conf.timeout || DEFAULT_NETWORK_TIMEOUT_MS;
        this.renderTimeout = conf.renderTimeout || DEFAULT_RENDER_TIMEOUT_MS;
        this.port = conf.livePort ?? DEFAULT_PORT;
        // The live page stays open, so the browser must not be recycled by age.
        this.screenshotHelper = screenshotHelper || new ScreenshotHelper({
            log,
            url: conf.url,
            chromiumPath: conf.chromiumPath,
            ignoreHTTPSErrors: conf.ignoreHTTPSErrors,
            jsFile: conf.jsFile,
            maxBrowserAgeMs: 0
        });

        this.clients = new Set();
        this.pagePromise = undefined;
        this.capturing = false;
        this.failing = false;
        this.timers = [];

        this.server = http.createServer((req, res) => this.handleRequest(req, res));
        this.server.on("error", (error) => {
            this.log.error(`Live server on port ${this.port} failed: ${describeError(error)}`);
        });
        this.server.listen(this.port, () => {
            this.log.info(`Live server listening on port ${this.port}`);
        });

        this.getPage().catch((error) => {
            this.log.error(`Could not open the page for the live stream: ${describeError(error)}`);
        });

        this.timers.push(setInterval(() => this.captureFrame(), conf.liveSnapshotInterval || DEFAULT_SNAPSHOT_INTERVAL_MS));
        if (conf.liveRefreshInterval > 0) {
            this.timers.push(setInterval(() => this.refreshPage(), conf.liveRefreshInterval));
        }
    }

    handleRequest(req, res) {
        if (req.url.endsWith("still")) {
            this.log.debug("Still image requested");
            this.screenshotHelper.getScreenshot(LIVE_WIDTH, LIVE_HEIGHT, this.networkTimeout, this.renderTimeout).then(
                (image) => {
                    mjpegServer.createReqHandler(req, res).write(image);
                },
                (error) => {
                    this.log.error(`Still image failed: ${describeError(error)}`);
                    res.writeHead(500);
                    res.end();
                }
            );
            return;
        }

        const client = mjpegServer.createReqHandler(req, res);
        this.clients.add(client);
        this.log.debug(`Live stream opened (${this.clients.size} client(s))`);
        res.on("close", () => {
            this.clients.delete(client);
            this.log.debug(`Live stream closed (${this.clients.size} client(s))`);
        });
    }

    /** Returns the long-lived page, opening it if needed. */
    getPage() {
        if (!this.pagePromise) {
            const pagePromise = this.screenshotHelper.getPage(LIVE_WIDTH, LIVE_HEIGHT, this.networkTimeout, this.renderTimeout);
            this.pagePromise = pagePromise;
            pagePromise.catch(() => {
                if (this.pagePromise === pagePromise) {
                    this.pagePromise = undefined;
                }
            });
        }
        return this.pagePromise;
    }

    async captureFrame() {
        if (this.clients.size === 0 || this.capturing) {
            return;
        }
        this.capturing = true;
        try {
            const page = await this.getPage();
            const image = await this.screenshotHelper.makeScreenshot(page);
            for (const client of this.clients) {
                client.write(image);
            }
            if (this.failing) {
                this.log.info("Live stream recovered");
                this.failing = false;
            }
        } catch (error) {
            // Log once per outage, not once per frame.
            if (!this.failing) {
                this.log.warn(`Live stream frame failed, reopening the page: ${describeError(error)}`);
                this.failing = true;
            }
            await this.dropPage();
        } finally {
            this.capturing = false;
        }
    }

    async refreshPage() {
        if (this.clients.size === 0 || !this.pagePromise) {
            return;
        }
        try {
            this.log.debug("Refreshing page");
            await this.screenshotHelper.refresh(await this.pagePromise, this.networkTimeout);
        } catch (error) {
            this.log.warn(`Refreshing the page failed: ${describeError(error)}`);
        }
    }

    async dropPage() {
        const pagePromise = this.pagePromise;
        this.pagePromise = undefined;
        if (pagePromise) {
            const page = await pagePromise.catch(() => undefined);
            if (page) {
                await this.screenshotHelper.closePage(page);
            }
        }
    }

    /** Stops the server and releases the browser. Called when Homebridge shuts down. */
    async close() {
        this.timers.forEach((timer) => clearInterval(timer));
        this.timers = [];
        for (const client of this.clients) {
            client.close();
        }
        this.clients.clear();
        this.server.close();
        this.server.closeAllConnections();
        await this.dropPage();
        await this.screenshotHelper.close();
    }
}

module.exports = CameraServer;
