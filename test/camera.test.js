"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const Camera = require("../CameraSource");
const {loadHomebridgeApi, fakeLog, JPEG} = require("./helpers");

const {hap} = loadHomebridgeApi();

function setup(conf = {}, getScreenshot = async () => JPEG) {
    const log = fakeLog();
    const calls = [];
    const screenshotHelper = {
        getScreenshot: (...args) => {
            calls.push(args);
            return getScreenshot(...args);
        },
        close: async () => {}
    };
    const camera = new Camera(hap, {name: "Test", url: "http://example.invalid", ...conf}, log, {screenshotHelper});
    return {camera, log, calls};
}

const snapshot = (camera, request = {width: 480, height: 270}) => new Promise((resolve) => {
    camera.handleSnapshotRequest(request, (error, image) => resolve({error, image}));
});

test("creates a HAP CameraController", () => {
    const {camera} = setup();
    assert.ok(camera.createController() instanceof hap.CameraController);
});

test("snapshot renders at the requested size times scale", async () => {
    const {camera, calls} = setup();
    const {error, image} = await snapshot(camera);
    assert.equal(error, undefined);
    assert.equal(image, JPEG);
    assert.deepEqual(calls[0], [720, 405, 10000, 1]);
});

test("width and height from the config override the requested size", async () => {
    const {camera, calls} = setup({width: 750, height: 1334, timeout: 5000, renderTimeout: 200});
    await snapshot(camera);
    assert.deepEqual(calls[0], [750, 1334, 5000, 200]);
});

test("snapshot dimensions are whole numbers", async () => {
    const {camera, calls} = setup({scale: 1.3});
    await snapshot(camera, {width: 333, height: 187});
    assert.deepEqual(calls[0].slice(0, 2), [433, 243]);
});

test("snapshots are cached for cacheTime seconds", async () => {
    const {camera, calls} = setup({cacheTime: 60});
    await snapshot(camera);
    await snapshot(camera);
    assert.equal(calls.length, 1);
    camera.lastSnapshotTime = Date.now() - 61000;
    await snapshot(camera);
    assert.equal(calls.length, 2);
});

test("snapshots are not cached without cacheTime", async () => {
    const {camera, calls} = setup();
    await snapshot(camera);
    await snapshot(camera);
    assert.equal(calls.length, 2);
});

test("a failed snapshot is reported to HomeKit and logged as error", async () => {
    const {camera, log} = setup({}, async () => {
        throw new Error("no browser");
    });
    const {error, image} = await snapshot(camera);
    assert.ok(error instanceof Error);
    assert.equal(image, undefined);
    assert.deepEqual(log.messages("error"), ["Snapshot failed: no browser"]);
});

test("prepareStream answers with (undefined, response), also for a wrapped callback", async () => {
    const {camera} = setup();
    const key = Buffer.alloc(16);
    const salt = Buffer.alloc(14);
    // HAP-NodeJS wraps the callback, so its length is 0 (issue #57).
    const result = await new Promise((resolve) => {
        camera.prepareStream({
            sessionID: "session-1",
            targetAddress: "10.0.0.2",
            video: {port: 1111, srtp_key: key, srtp_salt: salt},
            audio: {port: 2222, srtp_key: key, srtp_salt: salt}
        }, (...args) => resolve(args));
    });
    const [error, response] = result;
    assert.equal(error, undefined);
    assert.equal(response.video.port, 1111);
    assert.equal(response.audio.port, 2222);
    assert.equal(response.video.srtp_key, key);
    assert.equal(typeof response.video.ssrc, "number");
});

test("stream sessions are tracked from prepare to stop", () => {
    const {camera} = setup();
    const key = Buffer.alloc(16);
    const salt = Buffer.alloc(14);
    camera.prepareStream({sessionID: "s", targetAddress: "10.0.0.2", video: {port: 1, srtp_key: key, srtp_salt: salt}}, () => {});
    assert.equal(camera.pendingSessions.has("s"), true);
    camera.handleStreamRequest({sessionID: "s", type: "start"}, () => {});
    assert.equal(camera.pendingSessions.has("s"), false);
    assert.equal(camera.ongoingSessions.has("s"), true);
    camera.handleStreamRequest({sessionID: "s", type: "stop"}, () => {});
    assert.equal(camera.ongoingSessions.has("s"), false);
});
