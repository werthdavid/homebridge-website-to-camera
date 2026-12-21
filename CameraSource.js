"use strict";

const ScreenshotHelper = require("./ScreenshotHelper");
const {describeError} = require("./Logger");

const DEFAULT_SCALE = 1.5;
const DEFAULT_NETWORK_TIMEOUT_MS = 10000;
const DEFAULT_RENDER_TIMEOUT_MS = 1;

const VIDEO_OPTIONS = {
    resolutions: [
        [1920, 1080, 30],
        [320, 240, 15],
        [1280, 960, 30],
        [1280, 720, 30],
        [1024, 768, 30],
        [640, 480, 30],
        [640, 360, 30],
        [480, 360, 30],
        [480, 270, 30],
        [320, 240, 30],
        [320, 180, 30]
    ],
    codec: {
        profiles: [0, 1, 2],
        levels: [0, 1, 2]
    }
};

const AUDIO_OPTIONS = {
    comfort_noise: false,
    codecs: [
        {type: "OPUS", samplerate: 24},
        {type: "AAC-eld", samplerate: 16}
    ]
};

/**
 * HomeKit camera that answers snapshot requests with a screenshot of a website.
 *
 * Implements the HAP-NodeJS CameraStreamingDelegate. HomeKit also negotiates a
 * video stream, but this plugin never sends video: the Home app keeps showing
 * the snapshot. Use the live mode together with homebridge-camera-ffmpeg for
 * real video.
 */
class Camera {
    constructor(hap, conf, log, {screenshotHelper} = {}) {
        this.hap = hap;
        this.conf = conf;
        this.log = log;
        this.screenshotHelper = screenshotHelper || new ScreenshotHelper({
            log,
            url: conf.url,
            chromiumPath: conf.chromiumPath,
            ignoreHTTPSErrors: conf.ignoreHTTPSErrors,
            jsFile: conf.jsFile
        });

        this.pendingSessions = new Set();
        this.ongoingSessions = new Set();
        this.cachedImage = undefined;
        this.lastSnapshotTime = 0;
    }

    createController() {
        this.controller = new this.hap.CameraController({
            cameraStreamCount: 2,
            delegate: this,
            streamingOptions: {
                supportedCryptoSuites: [this.hap.SRTPCryptoSuites.AES_CM_128_HMAC_SHA1_80],
                video: VIDEO_OPTIONS,
                audio: AUDIO_OPTIONS
            }
        });
        return this.controller;
    }

    handleSnapshotRequest(request, callback) {
        const scale = this.conf.scale || DEFAULT_SCALE;
        const width = Math.round(this.conf.width || request.width * scale);
        const height = Math.round(this.conf.height || request.height * scale);
        const networkTimeout = this.conf.timeout || DEFAULT_NETWORK_TIMEOUT_MS;
        const renderTimeout = this.conf.renderTimeout || DEFAULT_RENDER_TIMEOUT_MS;
        const cacheTimeMs = (this.conf.cacheTime || 0) * 1000;

        this.log.debug(`Snapshot requested (${request.width}x${request.height}), rendering at ${width}x${height}`);

        if (cacheTimeMs > 0 && this.cachedImage && Date.now() - this.lastSnapshotTime < cacheTimeMs) {
            this.log.debug("Returning cached snapshot");
            callback(undefined, this.cachedImage);
            return;
        }

        const startedAt = Date.now();
        this.screenshotHelper.getScreenshot(width, height, networkTimeout, renderTimeout).then(
            (image) => {
                this.log.debug(`Snapshot taken in ${Date.now() - startedAt} ms (${image.length} bytes)`);
                this.lastSnapshotTime = Date.now();
                if (cacheTimeMs > 0) {
                    this.cachedImage = image;
                }
                callback(undefined, image);
            },
            (error) => {
                this.log.error(`Snapshot failed: ${describeError(error)}`);
                callback(error instanceof Error ? error : new Error(String(error)));
            }
        );
    }

    prepareStream(request, callback) {
        const sessionId = this.sessionKey(request.sessionID);
        this.log.debug(`Stream requested by ${request.targetAddress} (session ${sessionId})`);

        const response = {
            video: this.streamEndpoint(request.video)
        };
        if (request.audio) {
            response.audio = this.streamEndpoint(request.audio);
        }
        this.pendingSessions.add(sessionId);
        callback(undefined, response);

        // Warm up the browser, the Home app asks for a snapshot right after this.
        this.handleSnapshotRequest({width: 800, height: 600}, () => {});
    }

    handleStreamRequest(request, callback) {
        const sessionId = this.sessionKey(request.sessionID);
        this.log.debug(`Stream ${request.type} (session ${sessionId})`);

        if (request.type === "start" && this.pendingSessions.delete(sessionId)) {
            this.ongoingSessions.add(sessionId);
        } else if (request.type === "stop") {
            this.pendingSessions.delete(sessionId);
            this.ongoingSessions.delete(sessionId);
        }
        callback();
    }

    /** Releases the browser. Called when Homebridge shuts down. */
    close() {
        return this.screenshotHelper.close();
    }

    streamEndpoint(info) {
        return {
            port: info.port,
            ssrc: this.hap.CameraController.generateSynchronisationSource(),
            srtp_key: info.srtp_key,
            srtp_salt: info.srtp_salt
        };
    }

    sessionKey(sessionID) {
        if (Buffer.isBuffer(sessionID) || sessionID instanceof Uint8Array) {
            return this.hap.uuid.unparse(sessionID);
        }
        return String(sessionID);
    }
}

module.exports = Camera;
