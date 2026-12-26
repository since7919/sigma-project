/**
 * SIGMA Core Automated Regression Suite (`npm test`)
 * 1. Syntax check (`node --check`) on every JS module in SIGMA_SIM/js/
 * 2. 2026 KHCM Examples (ex1, ex2, ex3_base, ex3_imp) & Process View verification
 * 3. TSDAnalyzer MaxBand, wrap-around continuous movement & offset optimizer verification
 * 4. RoadManager curved links, Undo stack, sync preservation & MapPlatoonRenderer BFS verification
 * 5. SigmaUX Dirty Guard & Toast helper verification
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const JS_DIR = path.join(ROOT, 'SIGMA_SIM', 'js');

function loadScripts(files, extraCtx = {}) {
    const noop = () => {};
    const ctx = Object.assign({
        console,
        Math, Number, Array, Object, Map, Set, String, Boolean, JSON, Date, RegExp, Error, Promise,
        parseInt, parseFloat, isNaN, isFinite,
        document: {
            readyState: 'complete',
            getElementById: () => null,
            querySelector: () => null,
            querySelectorAll: () => [],
            createElement: () => ({ style: {}, classList: { add: noop, remove: noop }, appendChild: noop }),
            head: { appendChild: noop },
            body: { appendChild: noop },
            addEventListener: noop
        },
        localStorage: { getItem: () => null, setItem: noop, removeItem: noop },
        sessionStorage: { getItem: () => null, setItem: noop, removeItem: noop },
        setTimeout: noop,
        clearTimeout: noop,
        setInterval: noop,
        requestAnimationFrame: (fn) => fn(),
        addEventListener: noop
    }, extraCtx);
    ctx.window = ctx;
    ctx.globalThis = ctx;
    vm.createContext(ctx);
    for (const rel of files) {
        const abs = path.join(ROOT, rel);
        vm.runInContext(fs.readFileSync(abs, 'utf8'), ctx, { filename: rel });
    }
    return ctx;
}

function testAllJsSyntax() {
    const files = fs.readdirSync(JS_DIR).filter(f => f.endsWith('.js')).sort();
    assert(files.length >= 50, `Expected 50+ JS files, got ${files.length}`);
    for (const f of files) {
        execFileSync(process.execPath, ['--check', path.join(JS_DIR, f)], { stdio: 'pipe' });
    }
    console.log(`[PASS] Syntax check passed for all ${files.length} modules in SIGMA_SIM/js/`);
}

function testKhcmExamplesAndProcessView() {
    const ctx = loadScripts([
        'SIGMA_SIM/js/khcm_presets.js',
        'SIGMA_SIM/js/khcm_v9_core.js',
        'SIGMA_SIM/js/khcm_engine.js',
        'SIGMA_SIM/js/khcm_process_view.js',
        'SIGMA_SIM/js/khcm_analysis.js',
        'SIGMA_SIM/js/khcm_ui_tables.js',
        'SIGMA_SIM/js/khcm_ui_mount.js'
    ], {
        STATE: { activeJid: 'TEST1', junctions: { TEST1: { name: '테스트' } } }
    });

    const expected = {
        ex1: { delay: 84.8, los: 'E' },
        ex2: { delay: 30.4, los: 'C' },
        ex3_base: { delay: 44.9, los: 'C' },
        ex3_imp: { delay: 32.6, los: 'C' }
    };
    const dirs = ['SB', 'WB', 'NB', 'EB'];
    ctx.KHCM.currentJid = 'TEST1';

    for (const [pid, exp] of Object.entries(expected)) {
        ctx.KHCM.loadPreset(pid, 'TEST1');
        const analysis = ctx.KHCM.calculate('TEST1');
        assert.strictEqual(analysis.intersection.weightedDelay, exp.delay, `${pid} delay mismatch`);
        assert.strictEqual(analysis.intersection.los, exp.los, `${pid} LOS mismatch`);
        assert(dirs.every(d => ctx.KHCM.isApproachActive('TEST1', d)), `${pid} should auto-activate 4 approaches`);

        const data = ctx.KHCM.getJunctionData('TEST1');
        const sHtml = ctx.KHCM.renderSignalPageHtml(data, analysis, dirs);
        assert(!sHtml.includes('NaN'), `${pid} HTML contains NaN`);
        assert(sHtml.includes('[1단계]') && sHtml.includes('[4·5단계]'), `${pid} missing stage-by-direction process view`);
    }
    console.log('[PASS] KHCM 2026 examples (ex1, ex2, ex3_base, ex3_imp) + process view');
}

function testTsdAnalyzerAndOptimizer() {
    const ctx = loadScripts(['SIGMA_SIM/js/tsd_analyzer.js']);
    const A = ctx.TSDAnalyzer;

    const mapo = {
        id: 'MAPO',
        signalMaps: [{ movA: [8, 8, 8], yellowA: [3, 3, 3], movB: [4, 4, 3], yellowB: [3, 3, 3] }],
        dayPlans: [[{ offset: 71, splitA: [60, 55, 55], splitB: [60, 55, 55] }]],
        dayPlanMapIds: [0]
    };
    const gong = {
        id: 'GONG',
        signalMaps: [{ movA: [8, 6, 5], yellowA: [3, 3, 3], movB: [4, 2, 4], yellowB: [3, 3, 3] }],
        dayPlans: [[{ offset: 150, splitA: [45, 70, 55], splitB: [45, 70, 55] }]],
        dayPlanMapIds: [0]
    };
    const tt = 767 / (50 / 3.6);

    const gMapo8 = A.getGreenWindow(mapo, 'sn', 'down', 0, 0, 170, 71);
    assert.strictEqual(gMapo8[0].gLen, 170, 'Full-cycle continuous movement must be 170s');

    const bDown = A.calculateBandwidth('down', 'sn', [mapo, gong], [0, 767], 767, 170, [0, tt], 0, 0);
    assert(Math.abs(bDown.width - 42) < 0.5, `Expected down band 42s, got ${bDown.width}`);

    const opt = A.optimizeOffsets([mapo, gong], [0, 767], 767, 170, [0, tt], 0, 0, 'sn');
    assert(opt && opt.totalScore >= opt.initialScore, 'optimizeOffsets should not degrade total score');
    console.log('[PASS] TSDAnalyzer continuous green window, MaxBand & optimizeOffsets');
}

function testCurvedLinksUndoAndPlatoonBfs() {
    const attached = new Set();
    const fakeMap = {
        getZoom: () => 15,
        getBounds: () => ({ pad: () => ({ contains: () => true }) }),
        hasLayer: (l) => attached.has(l),
        addLayer: (l) => attached.add(l),
        removeLayer: (l) => attached.delete(l),
        latLngToContainerPoint: (ll) => ({ x: ll[1] * 100, y: ll[0] * 100 }),
        on: () => {},
        off: () => {}
    };
    const ctx = loadScripts([
        'SIGMA_SIM/js/rng_road_network.js',
        'SIGMA_SIM/js/rng_geometry.js',
        'SIGMA_SIM/js/rng_editor.js',
        'SIGMA_SIM/js/map_platoon.js'
    ], {
        L: {
            canvas: () => ({}),
            layerGroup: () => { const g = { addTo: (m) => { m.addLayer(g); return g; }, clearLayers: () => {} }; return g; },
            polyline: () => ({ addTo: () => {} })
        },
        map: fakeMap,
        STATE: {
            junctions: {
                A: { id: 'A', lat: 0, lng: 0, group: '1', name: 'A' },
                X: { id: 'X', lat: 0.5, lng: 0.5, group: '1', name: 'X' },
                B: { id: 'B', lat: 1, lng: 0, group: '1', name: 'B' }
            }
        }
    });

    const rm = ctx.RoadManager;
    rm.isActive = true;
    rm._handlersSetup = true;
    rm._syncNodesInternal();
    const nA = rm.nodes.find(n => n.id === 'A');
    const nX = rm.nodes.find(n => n.id === 'X');
    const nB = rm.nodes.find(n => n.id === 'B');

    rm._addEdgeRaw(nA, nX);
    rm._addEdgeRaw(nX, nB);
    rm.insertEdgeVertex([nA.index, nX.index], 0, { lat: 0.2, lng: 0.3 });
    assert.strictEqual(rm.getEdgeLatLngs(nA.index, nX.index).length, 3, 'Vertex insertion failed');
    assert(rm.undoLastEdit(), 'RoadManager undoLastEdit should succeed');
    assert.strictEqual(rm.getEdgeLatLngs(nA.index, nX.index).length, 2, 'Undo should restore straight edge');

    const mp = ctx.MapPlatoonRenderer;
    mp.map = fakeMap;
    const seg = mp.buildSegmentPath(nA, nB, { x: 0, y: 0 }, { x: 0, y: 100 });
    const midUp = mp.sampleSegment(seg, 0.5, false);
    assert.strictEqual(seg.pts.length, 3, 'BFS should route through excluded intermediate node X');
    assert(Math.abs(midUp.x - 50) < 1e-6 && Math.abs(midUp.y - 50) < 1e-6, 'Curved platoon midpoint mismatch');
    console.log('[PASS] RoadManager Undo, curved edge geometry & MapPlatoonRenderer BFS routing');
}

function testSigmaUxDirtyGuard() {
    const listeners = {};
    const ctx = loadScripts(['SIGMA_SIM/js/sigma_ux.js'], {
        addEventListener: (ev, fn) => { listeners[ev] = fn; }
    });
    assert.strictEqual(typeof ctx.showToast, 'function', 'window.showToast must be exposed');
    assert.strictEqual(typeof ctx.SigmaUX.confirm, 'function', 'SigmaUX.confirm must be exposed');
    assert.strictEqual(typeof ctx.SigmaUX.promptText, 'function', 'SigmaUX.promptText must be exposed');
    assert.strictEqual(typeof ctx.SigmaUX.verifyAdminPassword, 'function', 'SigmaUX.verifyAdminPassword must be exposed');
    assert.strictEqual(ctx.SigmaUX.dirty.isDirty(), false);
    ctx.SigmaUX.dirty.mark('tsd', '시공도');
    assert.strictEqual(ctx.SigmaUX.dirty.isDirty(), true);

    const evt = { prevented: false, preventDefault() { this.prevented = true; } };
    listeners.beforeunload(evt);
    assert.strictEqual(evt.prevented, true, 'beforeunload should warn when dirty');

    ctx.SigmaUX.dirty.clear('tsd');
    assert.strictEqual(ctx.SigmaUX.dirty.isDirty(), false);

    // Ensure zero native alert() / confirm() / prompt() calls remain in active JS modules
    const jsDir = path.join(ROOT, 'SIGMA_SIM/js');
    const dialogHits = [];
    for (const file of fs.readdirSync(jsDir).filter(f => f.endsWith('.js'))) {
        const lines = fs.readFileSync(path.join(jsDir, file), 'utf8').split(/\r?\n/);
        lines.forEach((line, idx) => {
            if (/^\s*\/\//.test(line) || /^\s*\*/.test(line)) return;
            const m = line.match(/(?<!\.)\b(alert|confirm|prompt)\s*\(/);
            if (m) dialogHits.push(`${file}:${idx + 1}[${m[1]}]`);
        });
    }
    assert.strictEqual(dialogHits.length, 0, `Unexpected native dialogs in: ${dialogHits.join(', ')}`);
    console.log('[PASS] SigmaUX modals, toast, dirty beforeunload guard & zero native alert/confirm/prompt');
}

function testPhasePedSumAndDualSync() {
    const sm = {
        pedGreenA: [10, 0, 0, 0, 0, 0, 0, 0],
        pedFlashA: [12, 0, 0, 0, 0, 0, 0, 0],
        pedGreenB: [0, 0, 0, 0, 0, 0, 0, 0],
        pedFlashB: [0, 0, 0, 0, 0, 0, 0, 0],
        pedA: [0, 0, 0, 0, 0, 0, 0, 0],
        pedB: [0, 0, 0, 0, 0, 0, 0, 0]
    };
    const ctx = loadScripts(['SIGMA_SIM/js/phase.js'], {
        document: {
            getElementById: (id) => (id === 'chk-dual-ring' ? { checked: false } : null),
            addEventListener: () => {}
        },
        STATE: {
            activeJid: 'L01-TEST',
            currentSignalMapIdx: 0,
            junctions: { 'L01-TEST': { signalMaps: [sm] } }
        },
        refreshVisibleArrows: () => {}
    });
    ctx.renderRingTables = () => {};
    ctx.updateMov('pedGreenA', 0, '15');
    assert.strictEqual(sm.pedA[0], 27, 'pedA should auto-sum pedGreenA(15) + pedFlashA(12)');
    assert.strictEqual(sm.pedGreenB[0], 15, 'Non-dual mode should mirror ring A to B');
    console.log('[PASS] phase.js pedestrian sum & dual-ring sync');
}

function testTsdPopupAndBumpScript() {
    const popupHtml = fs.readFileSync(path.join(ROOT, 'SIGMA_SIM/tsd_popup.html'), 'utf8');
    const inlineScripts = [...popupHtml.matchAll(/<script(?![^>]*src=)[^>]*>([\s\S]*?)<\/script>/g)];
    assert(inlineScripts.length >= 1, 'tsd_popup.html should contain inline script');
    for (const m of inlineScripts) {
        new Function(m[1]);
    }
    const dryOut = execFileSync(process.execPath, [path.join(ROOT, 'scripts/bump_version.js'), '--dry-run'], { encoding: 'utf8' });
    assert(dryOut.includes('SIGMA_SIM') && dryOut.includes('DRY-RUN'), 'bump_version.js --dry-run failed');
    console.log('[PASS] tsd_popup.html inline script syntax & bump_version.js --dry-run');
}

function testBackendMiddlewareAndRoutes() {
    const auth = require(path.join(ROOT, 'SIGMA_API/sigma-backend/middleware/auth.js'));
    assert.strictEqual(typeof auth.isValidAdminPassword, 'function');
    assert.strictEqual(auth.isValidAdminPassword(''), false);
    assert.strictEqual(auth.isValidAdminPassword('wrong-pw'), false);
    assert.strictEqual(auth.isValidAdminPassword('1234'), false, 'Legacy password bypass 1234 must be rejected');
    if (auth.ADMIN_WRITE_PASSWORD) {
        assert.strictEqual(auth.isValidAdminPassword(auth.ADMIN_WRITE_PASSWORD), true);
    } else {
        assert.strictEqual(auth.isValidAdminPassword('251227'), false, 'Hardcoded fallback password must be rejected');
    }

    const audit = require(path.join(ROOT, 'SIGMA_API/sigma-backend/middleware/audit_log.js'));
    const entry = audit.recordAudit({ action: 'UPDATE', target: 'L01-TEST', summary: 'unit-test', ip: '127.0.0.1' }, null);
    assert.strictEqual(entry.action, 'UPDATE');
    assert.strictEqual(entry.target, 'L01-TEST');
    const logs = audit.getAuditLogs(5);
    assert(logs.length >= 1 && logs[0].target === 'L01-TEST', 'Audit log ring buffer should return newest entry');

    const backendFiles = [
        'SIGMA_API/sigma-backend/app.js',
        'SIGMA_API/sigma-backend/services/shared.js',
        'SIGMA_API/sigma-backend/middleware/auth.js',
        'SIGMA_API/sigma-backend/middleware/audit_log.js',
        'SIGMA_API/sigma-backend/routes/safetyzone.js',
        'SIGMA_API/sigma-backend/routes/intersections.js',
        'SIGMA_API/sigma-backend/routes/sim_data.js',
        'SIGMA_API/sigma-backend/routes/junction_crud.js',
        'SIGMA_API/sigma-backend/routes/utic.js',
        'SIGMA_API/sigma-backend/routes/realtime.js',
        'SIGMA_API/sigma-backend/routes/ai.js',
        'SIGMA_API/sigma-backend/routes/proxy.js',
        'scripts/bump_version.js'
    ];
    for (const rel of backendFiles) {
        execFileSync(process.execPath, ['--check', path.join(ROOT, rel)]);
    }
    const hasBackendDeps = fs.existsSync(path.join(ROOT, 'SIGMA_API/sigma-backend/node_modules/express'));
    if (hasBackendDeps) {
        const { createAiRouter } = require(path.join(ROOT, 'SIGMA_API/sigma-backend/routes/ai.js'));
        const { createProxyRouter } = require(path.join(ROOT, 'SIGMA_API/sigma-backend/routes/proxy.js'));
        const { createSafetyzoneRouter } = require(path.join(ROOT, 'SIGMA_API/sigma-backend/routes/safetyzone.js'));
        const { createIntersectionsRouter } = require(path.join(ROOT, 'SIGMA_API/sigma-backend/routes/intersections.js'));
        const { createSimDataRouter } = require(path.join(ROOT, 'SIGMA_API/sigma-backend/routes/sim_data.js'));
        const { createJunctionCrudRouter } = require(path.join(ROOT, 'SIGMA_API/sigma-backend/routes/junction_crud.js'));
        const { createUticRouter } = require(path.join(ROOT, 'SIGMA_API/sigma-backend/routes/utic.js'));
        const { createRealtimeRouter } = require(path.join(ROOT, 'SIGMA_API/sigma-backend/routes/realtime.js'));
        assert.strictEqual(typeof createAiRouter, 'function');
        assert.strictEqual(typeof createProxyRouter, 'function');
        assert.strictEqual(typeof createSafetyzoneRouter, 'function');
        assert.strictEqual(typeof createIntersectionsRouter, 'function');
        assert.strictEqual(typeof createSimDataRouter, 'function');
        assert.strictEqual(typeof createJunctionCrudRouter, 'function');
        assert.strictEqual(typeof createUticRouter, 'function');
        assert.strictEqual(typeof createRealtimeRouter, 'function');
        console.log('[PASS] Backend auth middleware, audit log & 8 modular router syntax/export checks');
    } else {
        console.log('[PASS] Backend auth middleware, audit log & 13 module syntax checks (deps skipped in CI)');
    }
}

function testMappedPlanIndexResolution() {
    const ctx = loadScripts(['SIGMA_SIM/js/utils.js'], {
        STATE: { junctions: {}, groups: {} },
        document: { getElementById: () => null, addEventListener: () => {} }
    });
    const fakeJ = {
        id: 'L02-TEST',
        weeklyPlan: '1;1;1;1;1;1;1',
        dayPlanMapIds: [0],
        schedules: [[
            { sIdx: 0, h: 6, m: 0, cycle: 140, idx: 1 },
            { sIdx: 1, h: 9, m: 0, cycle: 150, idx: 5 },
            { sIdx: 2, h: 11, m: 30, cycle: 160, idx: 9 },
            { sIdx: 3, h: -1, m: 0, cycle: 0, idx: 4 }
        ]],
        dayPlans: [Array.from({ length: 16 }, (_, k) => (
            k === 8 ? { cycle: 160, offset: 47, splitA: [40, 40, 40, 40, 0, 0, 0, 0], splitB: [40, 40, 40, 40, 0, 0, 0, 0] }
                    : { cycle: 0, offset: 0, splitA: [0, 0, 0, 0, 0, 0, 0, 0], splitB: [0, 0, 0, 0, 0, 0, 0, 0] }
        ))]
    };
    const off = ctx.getCurrentOperatingOffset(fakeJ, 13 * 3600, 0);
    assert.strictEqual(off, 47, 'getCurrentOperatingOffset must resolve sched[activeIdx].idx - 1 (slot 8), not raw schedule row index 2');
    console.log('[PASS] sched.idx -> dayPlans slot mapping (prevents all-red empty padding slot bug)');
}

testAllJsSyntax();
testKhcmExamplesAndProcessView();
testTsdAnalyzerAndOptimizer();
testCurvedLinksUndoAndPlatoonBfs();
testSigmaUxDirtyGuard();
testPhasePedSumAndDualSync();
testTsdPopupAndBumpScript();
testMappedPlanIndexResolution();
testBackendMiddlewareAndRoutes();
console.log('\nALL SIGMA REGRESSION TESTS PASSED.');
