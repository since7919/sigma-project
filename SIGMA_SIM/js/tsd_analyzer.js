/**
 * ==============================================================================
 * SIGMA_SIM - TSD Max Band & Platoon Trajectory Analyzer (Shared SSOT Core)
 * ==============================================================================
 * @file tsd_analyzer.js
 * @description
 * - 시공도(index.html) 및 확대 비교 팝업(tsd_popup.html)이 공통으로 사용하는 순수 공학 연산 엔진
 * - 녹색신호창 추출(전 주기 래핑 연속 녹색 보정 포함), MaxBand 전수 탐색,
 *   양방향 오프셋 자동 최적화, 차량군 궤적 시뮬레이션 제공
 * ==============================================================================
 */
(function (root) {
    'use strict';

    class TSDAnalyzer {
        static getGreenWindow(j, axis, dir, dayIdx, pIdx, cycle, offsetOverride) {
            const sm = typeof getEffectiveSignalMap === 'function'
                ? getEffectiveSignalMap(j, dayIdx, pIdx)
                : ((j.signalMaps && j.signalMaps[((j.dayPlanMapIds && j.dayPlanMapIds[dayIdx]) ? j.dayPlanMapIds[dayIdx] : 0)])
                    ? j.signalMaps[((j.dayPlanMapIds && j.dayPlanMapIds[dayIdx]) ? j.dayPlanMapIds[dayIdx] : 0)]
                    : null);
            if (!sm) return [];

            const tod = typeof getEffectiveDayPlan === 'function'
                ? getEffectiveDayPlan(j, dayIdx, pIdx)
                : ((j.dayPlans && j.dayPlans[dayIdx]) ? j.dayPlans[dayIdx][pIdx] : null);
            if (!tod) return [];
            const offset = (offsetOverride !== undefined && offsetOverride !== null) ? offsetOverride : (tod.offset || 0);

            const targetMov = (dir === 'up') ? (axis === 'ew' ? 2 : 4) : (axis === 'ew' ? 6 : 8);

            let targetRing = -1;
            if ((sm.movA || []).includes(targetMov)) targetRing = 0;
            else if ((sm.movB || []).includes(targetMov)) targetRing = 1;
            if (targetRing === -1) return [];

            const splits = (targetRing === 0) ? (tod.splitA || []) : (tod.splitB || []);
            const yellows = (targetRing === 0) ? (sm.yellowA || []) : (sm.yellowB || []);
            const movs = (targetRing === 0) ? (sm.movA || []) : (sm.movB || []);

            let currentT = 0;
            const blocks = [];
            for (let i = 0; i < splits.length; i++) {
                const split = splits[i] || 0;
                if (split <= 0) continue;
                if (movs[i] === targetMov) {
                    blocks.push({
                        start: currentT,
                        end: currentT + split,
                        yellowTime: yellows[i] || 0
                    });
                }
                currentT += split;
            }
            if (blocks.length === 0) return [];

            const mergedBlocks = [];
            let currentBlock = Object.assign({}, blocks[0]);
            for (let i = 1; i < blocks.length; i++) {
                const b = blocks[i];
                if (Math.abs(b.start - currentBlock.end) < 0.1) {
                    currentBlock.end = b.end;
                    currentBlock.yellowTime = b.yellowTime;
                } else {
                    mergedBlocks.push(currentBlock);
                    currentBlock = Object.assign({}, b);
                }
            }
            mergedBlocks.push(currentBlock);

            if (mergedBlocks.length > 1) {
                const first = mergedBlocks[0];
                const last = mergedBlocks[mergedBlocks.length - 1];
                if (Math.abs(last.end - cycle) < 0.1 && Math.abs(first.start - 0) < 0.1) {
                    first.start = last.start - cycle;
                    mergedBlocks.pop();
                }
            }

            const windows = [];
            for (const mb of mergedBlocks) {
                const rawSpan = mb.end - mb.start;
                // 전 주기 동일 이동류(예: [8,8,8]) 연속 녹색인 경우 가상 황색/적색 공백 없이 전 주기 녹색 처리
                if (rawSpan >= cycle - 0.1) {
                    windows.push({ gStart: 0, gLen: cycle });
                    continue;
                }
                const gLen = Math.max(0, rawSpan - mb.yellowTime);
                if (gLen > 0) {
                    const gStart = ((offset + mb.start) % cycle + cycle) % cycle;
                    windows.push({ gStart, gLen });
                }
            }
            return windows;
        }

        static checkSignalAtArrival(member, axis, dir, dayIdx, pIdx, cycle, arrT, offsetOverride) {
            const greens = this.getGreenWindow(member, axis, dir, dayIdx, pIdx, cycle, offsetOverride);
            if (!greens || greens.length === 0) {
                return { isGreen: true, waitTime: 0, nextGreenT: arrT };
            }

            const tMod = ((arrT % cycle) + cycle) % cycle;
            let isGreen = false;
            let minWait = cycle;

            for (const g of greens) {
                if (g.gLen >= cycle - 0.05) {
                    isGreen = true;
                    minWait = 0;
                    break;
                }
                const gS = g.gStart;
                const gE = (gS + g.gLen) % cycle;
                const inWindow = (gS < gE)
                    ? (tMod >= gS && tMod < gE)
                    : (tMod >= gS || tMod < gE);

                if (inWindow) {
                    isGreen = true;
                    minWait = 0;
                    break;
                }
                let wait = (gS - tMod);
                if (wait <= 0) wait += cycle;
                if (wait < minWait) minWait = wait;
            }

            if (isGreen) return { isGreen: true, waitTime: 0, nextGreenT: arrT };
            return { isGreen: false, waitTime: minWait, nextGreenT: arrT + minWait };
        }

        static _resolveOffset(offsets, member, idx, pIdx) {
            if (!offsets) return undefined;
            if (Array.isArray(offsets)) return offsets[idx];
            if (member && offsets[member.id] !== undefined) {
                const entry = offsets[member.id];
                return (entry && typeof entry === 'object') ? entry[pIdx] : entry;
            }
            return undefined;
        }

        static buildVehicleTrajectory(members, distances, segSpeeds, axis, dir, dayIdx, pIdx, cycle, depT0, offsets, fallbackSpeed = 50) {
            const isUp = (dir === 'up');
            const sortedIndices = isUp
                ? members.map((_, i) => i)
                : members.map((_, i) => i).reverse();

            const segments = [];
            let curT = depT0;

            const firstIdx = sortedIndices[0];
            const off0 = this._resolveOffset(offsets, members[firstIdx], firstIdx, pIdx);
            const firstSig = this.checkSignalAtArrival(members[firstIdx], axis, dir, dayIdx, pIdx, cycle, curT, off0);
            if (!firstSig.isGreen && firstSig.waitTime > 0) {
                segments.push({
                    type: 'stop',
                    t0: curT,
                    t1: curT + firstSig.waitTime,
                    nodeIdx: firstIdx,
                    dist: distances[firstIdx]
                });
                curT += firstSig.waitTime;
            }

            for (let step = 0; step < sortedIndices.length - 1; step++) {
                const fromIdx = sortedIndices[step];
                const toIdx = sortedIndices[step + 1];

                const segDist = Math.abs(distances[toIdx] - distances[fromIdx]);
                const segSpeedIdx = isUp ? fromIdx : toIdx;
                const spd = (Array.isArray(segSpeeds) && segSpeeds[segSpeedIdx])
                    ? segSpeeds[segSpeedIdx]
                    : (Number.isFinite(fallbackSpeed) && fallbackSpeed > 0 ? fallbackSpeed : 50);
                const v = (spd / 3.6);
                const travelTime = (v > 0) ? (segDist / v) : 1;

                const tMoveStart = curT;
                const tMoveEnd = curT + travelTime;
                segments.push({
                    type: 'move',
                    t0: tMoveStart,
                    t1: tMoveEnd,
                    fromNode: fromIdx,
                    toNode: toIdx,
                    fromDist: distances[fromIdx],
                    toDist: distances[toIdx],
                    travelTime: travelTime
                });
                curT = tMoveEnd;

                if (step < sortedIndices.length - 1) {
                    const offTo = this._resolveOffset(offsets, members[toIdx], toIdx, pIdx);
                    const sig = this.checkSignalAtArrival(members[toIdx], axis, dir, dayIdx, pIdx, cycle, curT, offTo);
                    if (!sig.isGreen && sig.waitTime > 0) {
                        segments.push({
                            type: 'stop',
                            t0: curT,
                            t1: curT + sig.waitTime,
                            nodeIdx: toIdx,
                            dist: distances[toIdx]
                        });
                        curT += sig.waitTime;
                    }
                }
            }

            return { depT: depT0, arrT: curT, segments: segments };
        }

        static getVehicleStateAtTime(traj, T_cur, getY, isUp, m = 0, members = null, axis = 'ew') {
            if (!traj || T_cur < traj.depT || T_cur > traj.arrT) return null;
            const fnGetY = (typeof getY === 'function') ? getY : (() => 0);

            let st = null;
            for (const seg of traj.segments) {
                if (T_cur >= seg.t0 && T_cur <= seg.t1) {
                    if (seg.type === 'stop') {
                        const baseY = fnGetY(seg.nodeIdx, seg.dist);
                        const queueY = baseY + (isUp ? (m * 8 + 3) : (-m * 8 - 3));
                        st = {
                            isStopped: true,
                            nodeIdx: seg.nodeIdx,
                            dist: seg.dist,
                            y: queueY,
                            baseY: baseY,
                            waitTimeRem: Math.max(0, seg.t1 - T_cur),
                            totalWait: seg.t1 - seg.t0
                        };
                        break;
                    } else if (seg.type === 'move') {
                        const dur = seg.t1 - seg.t0;
                        const ratio = dur > 0 ? Math.min(1, Math.max(0, (T_cur - seg.t0) / dur)) : 0;
                        const curDist = seg.fromDist + ratio * (seg.toDist - seg.fromDist);
                        const interpNode = seg.fromNode + ratio * (seg.toNode - seg.fromNode);
                        const y = fnGetY(interpNode, curDist);

                        const prevRatio = Math.max(0, ratio - 0.2);
                        const prevDist = seg.fromDist + prevRatio * (seg.toDist - seg.fromDist);
                        const prevInterpNode = seg.fromNode + prevRatio * (seg.toNode - seg.fromNode);
                        const prevY = fnGetY(prevInterpNode, prevDist);

                        st = {
                            isStopped: false,
                            fromNode: seg.fromNode,
                            toNode: seg.toNode,
                            dist: curDist,
                            y: y,
                            prevY: prevY,
                            ratio: ratio
                        };
                        break;
                    }
                }
            }

            if (!st) return null;

            if (members && typeof root.getJunctionSignalState === 'function') {
                const isSignalSimActive = !!(root.STATE && (root.STATE.simTimer || root.STATE.isSimRunning));
                if (isSignalSimActive) {
                    if (st.isStopped) {
                        const j = members[st.nodeIdx];
                        if (j) {
                            const sig = root.getJunctionSignalState(j.id, axis, isUp ? 'up' : 'down');
                            if (sig && sig.st === 'G') {
                                st.isStopped = false;
                            } else if (sig && (sig.st === 'R' || sig.st === 'Y') && sig.rem > 0) {
                                st.waitTimeRem = sig.rem;
                            }
                        }
                    } else if (!st.isStopped && st.ratio >= 0.88) {
                        const nextJ = members[st.toNode];
                        if (nextJ) {
                            const sig = root.getJunctionSignalState(nextJ.id, axis, isUp ? 'up' : 'down');
                            if (sig && (sig.st === 'R' || sig.st === 'Y')) {
                                const baseY = fnGetY(st.toNode, st.dist);
                                const queueY = baseY + (isUp ? (m * 8 + 3) : (-m * 8 - 3));
                                st.isStopped = true;
                                st.nodeIdx = st.toNode;
                                st.y = queueY;
                                st.baseY = baseY;
                                st.waitTimeRem = sig.rem || 15;
                            }
                        }
                    }
                }
            }

            return st;
        }

        static forEachPlatoonVehicle(params, callback) {
            const { members, distances, speeds, axis, dayIdx, pIdx, cycle, T_cur, getY, bandUp, bandDown, trafficVolume, offsets, fallbackSpeed } = params;
            if (!members || members.length < 2 || cycle <= 0 || typeof callback !== 'function') return;

            const volKey = trafficVolume || (root.STATE && root.STATE.tsdTrafficVolume) || 'medium';
            const profile = (root.TSD_TRAFFIC_PROFILES && root.TSD_TRAFFIC_PROFILES[volKey]) || {
                coordCars: 4, uncoordCars: 3, headway: 2.2
            };
            const numCoord = profile.coordCars;
            const numUncoord = profile.uncoordCars;
            const headway = profile.headway;
            const dummyGetY = (typeof getY === 'function') ? getY : (() => 0);

            const upBaseStart = (bandUp && bandUp.width > 0) ? bandUp.start : 15;
            for (let rep = -2; rep <= 5; rep++) {
                const pDepT = rep * cycle + upBaseStart;
                for (let m = 0; m < numCoord; m++) {
                    const depT = pDepT + m * headway;
                    const traj = this.buildVehicleTrajectory(members, distances, speeds, axis, 'up', dayIdx, pIdx, cycle, depT, offsets, fallbackSpeed);
                    const st = this.getVehicleStateAtTime(traj, T_cur, dummyGetY, true, m, members, axis);
                    if (st) callback(st, true, m, false);
                }

                if (bandUp && bandUp.width > 0) {
                    const uncoordDepT = rep * cycle + ((upBaseStart + cycle * 0.5) % cycle);
                    for (let m = 0; m < numUncoord; m++) {
                        const depT = uncoordDepT + m * (headway * 1.15);
                        const traj = this.buildVehicleTrajectory(members, distances, speeds, axis, 'up', dayIdx, pIdx, cycle, depT, offsets, fallbackSpeed);
                        const st = this.getVehicleStateAtTime(traj, T_cur, dummyGetY, true, m, members, axis);
                        if (st) callback(st, true, m, true);
                    }
                }
            }

            const downBaseStart = (bandDown && bandDown.width > 0) ? bandDown.start : 25;
            for (let rep = -2; rep <= 5; rep++) {
                const pDepT = rep * cycle + downBaseStart;
                for (let m = 0; m < numCoord; m++) {
                    const depT = pDepT + m * headway;
                    const traj = this.buildVehicleTrajectory(members, distances, speeds, axis, 'down', dayIdx, pIdx, cycle, depT, offsets, fallbackSpeed);
                    const st = this.getVehicleStateAtTime(traj, T_cur, dummyGetY, false, m, members, axis);
                    if (st) callback(st, false, m, false);
                }

                if (bandDown && bandDown.width > 0) {
                    const uncoordDepT = rep * cycle + ((downBaseStart + cycle * 0.5) % cycle);
                    for (let m = 0; m < numUncoord; m++) {
                        const depT = uncoordDepT + m * (headway * 1.15);
                        const traj = this.buildVehicleTrajectory(members, distances, speeds, axis, 'down', dayIdx, pIdx, cycle, depT, offsets, fallbackSpeed);
                        const st = this.getVehicleStateAtTime(traj, T_cur, dummyGetY, false, m, members, axis);
                        if (st) callback(st, false, m, true);
                    }
                }
            }
        }

        static calculateBandwidth(dir, axis, members, distances, totalDist, cycle, travelTimes, dayIdx, pIdx, offsets) {
            if (!members || members.length < 2 || cycle <= 0) {
                return { width: 0, start: 0, validCount: 0 };
            }

            const totalTT = travelTimes[travelTimes.length - 1] || 1;
            const validNodes = [];
            for (let i = 0; i < members.length; i++) {
                const off = this._resolveOffset(offsets, members[i], i, pIdx);
                const greens = this.getGreenWindow(members[i], axis, dir, dayIdx, pIdx, cycle, off);
                if (greens && greens.length > 0) {
                    validNodes.push({ idx: i, tt: travelTimes[i], greens: greens });
                }
            }
            if (validNodes.length < 2) return { width: 0, start: 0, validCount: validNodes.length };

            let bestW = 0, bestS = 0;
            for (let t = 0; t < cycle; t += 0.25) {
                let minR = cycle, ok = true;
                for (const node of validNodes) {
                    const travel = (dir === 'up') ? node.tt : (totalTT - node.tt);
                    const arrival = ((t + travel) % cycle + cycle) % cycle;

                    let maxRemForThisNode = -1;
                    for (const g of node.greens) {
                        if (g.gLen >= cycle - 0.05) {
                            maxRemForThisNode = cycle;
                            break;
                        }
                        const gS = g.gStart;
                        const gE = (gS + g.gLen) % cycle;
                        const isGreen = (gS < gE)
                            ? (arrival >= gS && arrival < gE)
                            : (arrival >= gS || arrival < gE);

                        if (isGreen) {
                            const rem = (gS < gE)
                                ? (gE - arrival)
                                : (arrival >= gS ? cycle - arrival + gE : gE - arrival);
                            if (rem > maxRemForThisNode) maxRemForThisNode = rem;
                        }
                    }

                    if (maxRemForThisNode < 0) { ok = false; break; }
                    if (maxRemForThisNode < minR) minR = maxRemForThisNode;
                }
                if (ok && minR > bestW) { bestW = minR; bestS = t; }
            }

            return { width: bestW, start: bestS, validCount: validNodes.length };
        }

        // 팝업(tsd_popup.html) 호환 별칭
        static calcBand(dir, axis, members, distances, totalDist, cycle, travelTimes, dayIdx, pIdx, offsets) {
            return this.calculateBandwidth(dir, axis, members, distances, totalDist, cycle, travelTimes, dayIdx, pIdx, offsets);
        }

        static findMaxBand(members, distances, travelTimes, dir, axis, dayIdx, pIdx, cycle, offsets) {
            if (!members || members.length < 2 || cycle <= 0) {
                return { bandwidth: 0, width: 0, t0: 0, start: 0, ratio: 0, validCount: 0 };
            }
            const totalDist = (distances && distances.length > 0) ? distances[distances.length - 1] : 0;
            const res = this.calculateBandwidth(dir, axis, members, distances, totalDist, cycle, travelTimes, dayIdx, pIdx, offsets);
            const w = (res && res.width) ? res.width : 0;
            const s = (res && res.start) ? res.start : 0;
            return {
                bandwidth: w,
                width: w,
                t0: s,
                start: s,
                ratio: cycle > 0 ? Math.round((w / cycle) * 1000) / 10 : 0,
                validCount: (res && res.validCount) ? res.validCount : 0
            };
        }

        static optimizeOffsets(members, distances, totalDist, cycle, travelTimes, dayIdx, pIdx, axis = 'ew', currentOffsetsMap = null) {
            if (!members || members.length < 2 || cycle <= 0) return null;

            const N = members.length;
            const currentOffsets = members.map((m, idx) => {
                if (currentOffsetsMap) {
                    const v = this._resolveOffset(currentOffsetsMap, m, idx, pIdx);
                    if (v !== undefined) return v;
                }
                const tod = typeof getEffectiveDayPlan === 'function'
                    ? getEffectiveDayPlan(m, dayIdx, pIdx)
                    : (m.dayPlans && m.dayPlans[dayIdx] ? m.dayPlans[dayIdx][pIdx] : null);
                return tod ? (tod.offset || 0) : 0;
            });

            const initUp = this.calculateBandwidth('up', axis, members, distances, totalDist, cycle, travelTimes, dayIdx, pIdx, currentOffsets);
            const initDown = this.calculateBandwidth('down', axis, members, distances, totalDist, cycle, travelTimes, dayIdx, pIdx, currentOffsets);
            let bestScore = (initUp.width || 0) + (initDown.width || 0);
            let bestOffsets = [...currentOffsets];

            let candidate = [0];
            const step = cycle > 130 ? 3 : 2;

            for (let i = 1; i < N; i++) {
                let localBestOffset = 0;
                let localBestW = -1;

                for (let off = 0; off < cycle; off += step) {
                    const testOffsets = [...candidate, off];
                    for (let k = i + 1; k < N; k++) testOffsets.push(currentOffsets[k]);

                    const up = this.calculateBandwidth('up', axis, members, distances, totalDist, cycle, travelTimes, dayIdx, pIdx, testOffsets);
                    const down = this.calculateBandwidth('down', axis, members, distances, totalDist, cycle, travelTimes, dayIdx, pIdx, testOffsets);
                    const score = (up.width || 0) + (down.width || 0);

                    if (score > localBestW) {
                        localBestW = score;
                        localBestOffset = off;
                    }
                }
                candidate.push(localBestOffset);
            }

            // 로컬 힐클라이밍 미세조정 (+-1s, +-2s)
            for (let iter = 0; iter < 2; iter++) {
                for (let i = 1; i < N; i++) {
                    const orig = candidate[i];
                    for (const delta of [-2, -1, 1, 2]) {
                        const testOff = (orig + delta + cycle) % cycle;
                        candidate[i] = testOff;
                        const up = this.calculateBandwidth('up', axis, members, distances, totalDist, cycle, travelTimes, dayIdx, pIdx, candidate);
                        const down = this.calculateBandwidth('down', axis, members, distances, totalDist, cycle, travelTimes, dayIdx, pIdx, candidate);
                        const score = (up.width || 0) + (down.width || 0);
                        if (score > bestScore) {
                            bestScore = score;
                            bestOffsets = [...candidate];
                        } else {
                            candidate[i] = orig;
                        }
                    }
                }
            }

            const finalUp = this.calculateBandwidth('up', axis, members, distances, totalDist, cycle, travelTimes, dayIdx, pIdx, bestOffsets);
            const finalDown = this.calculateBandwidth('down', axis, members, distances, totalDist, cycle, travelTimes, dayIdx, pIdx, bestOffsets);

            return {
                offsets: bestOffsets,
                upWidth: finalUp.width || 0,
                downWidth: finalDown.width || 0,
                totalScore: (finalUp.width || 0) + (finalDown.width || 0),
                initialScore: (initUp.width || 0) + (initDown.width || 0)
            };
        }
    }

    root.TSDAnalyzer = TSDAnalyzer;
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = TSDAnalyzer;
    }
})(typeof window !== 'undefined' ? window : globalThis);
