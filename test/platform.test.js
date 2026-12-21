"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {EventEmitter} = require("node:events");
const registerPlugin = require("../index");
const {loadHomebridgeApi, fakeLog} = require("./helpers");

const homebridge = loadHomebridgeApi();
const {hap} = homebridge;

/** The parts of the Homebridge API the plugin uses, with the real HAP classes. */
function fakeApi() {
    const api = new EventEmitter();
    api.hap = hap;
    api.platformAccessory = homebridge.platformAccessory;
    api.registered = [];
    api.published = [];
    api.registerPlatform = (...args) => api.registered.push(args);
    api.publishExternalAccessories = (plugin, accessories) => api.published.push({plugin, accessories});
    return api;
}

function launch(config) {
    const api = fakeApi();
    const log = fakeLog();
    registerPlugin(api);
    const [pluginName, platformName, Platform] = api.registered[0];
    const platform = new Platform(log, config, api);
    api.emit("didFinishLaunching");
    return {api, log, platform, pluginName, platformName};
}

test("registers the platform under its existing names", () => {
    const {pluginName, platformName} = launch({cameras: []});
    assert.equal(pluginName, "homebridge-website-to-camera");
    assert.equal(platformName, "website-camera");
});

test("publishes each camera as an external camera accessory", () => {
    const {api} = launch({cameras: [{name: "Test", url: "http://example.invalid"}]});
    assert.equal(api.published.length, 1);
    assert.equal(api.published[0].plugin, "homebridge-website-to-camera");
    const [accessory] = api.published[0].accessories;
    assert.equal(accessory.displayName, "Test");
    assert.equal(accessory.category, hap.Categories.CAMERA);
    const streams = accessory.services.filter((service) => service.UUID === hap.Service.CameraRTPStreamManagement.UUID);
    assert.equal(streams.length, 2);
});

// HomeKit identifies a camera by this UUID. If it changes, users have to pair again.
test("accessory UUID and serial number stay stable", () => {
    const {api} = launch({
        cameras: [
            {name: "Test", url: "x"},
            {name: "Google Maps Traffic", url: "x"},
            {name: "A", id: "myid", url: "x"}
        ]
    });
    const serial = (accessory) => accessory.getService(hap.Service.AccessoryInformation)
        .getCharacteristic(hap.Characteristic.SerialNumber).value;
    const actual = api.published[0].accessories.map((accessory) => [accessory.UUID, serial(accessory)]);
    assert.deepEqual(actual, [
        ["2e8a6717-0efe-4aff-8c05-7f51a4883b42", "84101115116"],
        ["c900b405-d2f9-45f4-93e9-218cea46cc96", "711111111031"],
        ["ec48d35e-52b0-4b1c-a0b1-399270fc10be", "myid"]
    ]);
});

test("a camera without url is skipped with an error, the others still work", () => {
    const {api, log} = launch({cameras: [{name: "Broken"}, {name: "Test", url: "http://example.invalid"}]});
    assert.equal(api.published[0].accessories.length, 1);
    assert.deepEqual(log.messages("error"), ['Camera "Broken" has no "url" and is skipped']);
});

test("cameras whose names start alike collide and the second one is skipped", () => {
    const {api, log} = launch({
        cameras: [
            {name: "Google Maps Traffic", url: "x"},
            {name: "Google Maps Traffic #2", url: "x"},
            {name: "Google Maps Traffic #3", id: "traffic3", url: "x"}
        ]
    });
    assert.deepEqual(api.published[0].accessories.map((accessory) => accessory.displayName), ["Google Maps Traffic", "Google Maps Traffic #3"]);
    assert.match(log.messages("error")[0], /"Google Maps Traffic #2" has the same identifier as "Google Maps Traffic"/);
});

test("warns when no cameras are configured", () => {
    const {api, log} = launch({});
    assert.equal(api.published.length, 0);
    assert.deepEqual(log.messages("warn"), ["No cameras configured"]);
});

test("the debug option prints camera debug lines at info level", () => {
    const {api, log} = launch({debug: true, cameras: [{name: "Test", url: "http://example.invalid"}]});
    api.published[0].accessories[0].log.debug("details");
    assert.ok(log.messages("info").includes("[Test] details"));
});

test("shutdown closes every camera", async () => {
    const {api} = launch({cameras: [{name: "Test", url: "http://example.invalid"}]});
    const [accessory] = api.published[0].accessories;
    let closed = false;
    accessory.camera.close = async () => {
        closed = true;
    };
    api.emit("shutdown");
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(closed, true);
});
