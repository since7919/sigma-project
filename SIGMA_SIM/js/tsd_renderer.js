/**
 * SIGMA TSD 캔버스 렌더링 · 테마 · 차량군 애니메이션 · 도면출력 모듈 (tsd_renderer.js)
 * TSDEngine.prototype 확장
 */
Object.assign(TSDEngine.prototype, {
    render() {
        if (!this.canvas) return;
        const container = this.canvas.parentElement;
        if (!container) return;
        const dpr = window.devicePixelRatio || 1;
        const fitMode = this.state.heightMode || 'fit';
        const hudEl = container.querySelector('#tsd-offset-hud');
        const hudH = hudEl ? hudEl.offsetHeight : 0;
        const availW = container.clientWidth;
        const availH = Math.max(260, container.clientHeight - hudH);

        let logicalH = availH;
        const memberCnt = (this.state.members && this.state.members.length) || 0;
        if (fitMode === 'standard') {
            container.style.overflowY = 'auto';
            const distH = this.state.totalDist > 0 ? Math.round(this.state.totalDist * 0.28) : 0;
            const nodeH = memberCnt > 1 ? memberCnt * 54 : 0;
            logicalH = Math.max(320, Math.min(2800, Math.max(distH, nodeH)));
        } else if (fitMode === 'wide') {
            container.style.overflowY = 'auto';
            const baseH = memberCnt > 1 ? memberCnt * 78 : availH;
            logicalH = Math.max(Math.round(availH * 1.45), Math.min(3400, baseH));
        } else if (fitMode === 'compact') {
            container.style.overflowY = 'hidden';
            logicalH = Math.max(260, Math.round(availH * 0.78));
        } else {
            container.style.overflowY = '';
            logicalH = availH;
        }

        const targetW = Math.round(availW * dpr);
        const targetH = Math.round(logicalH * dpr);

        // [최적화] 크기가 실제 변경된 경우에만 버퍼 재할당하여 60fps 렌더 병목 제거
        if (this.canvas.width !== targetW || this.canvas.height !== targetH) {
            this.canvas.width = targetW;
            this.canvas.height = targetH;
        }
        this.canvas.style.width = `${availW}px`;
        this.canvas.style.height = `${logicalH}px`;
        this.ctx.setTransform(1, 0, 0, 1, 0, 0);
        this.ctx.scale(dpr, dpr);

        const w = availW, h = logicalH;
        this.state.hitRegions = [];
        const cfg = this.config, ctx = this.ctx;
        ctx.fillStyle = cfg.colors.bg;
        ctx.fillRect(0, 0, w, h);
        
        ctx.fillStyle = cfg.colors.sidebarBg || 'rgba(15, 23, 42, 0.96)';
        ctx.fillRect(0, 0, cfg.padding.left, h);
        
        ctx.strokeStyle = cfg.colors.sidebarBorder || 'rgba(148, 163, 184, 0.16)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(cfg.padding.left, 0);
        ctx.lineTo(cfg.padding.left, h);
        ctx.stroke();

        if (this.state.members.length < 2) {
            this.drawMessage("교차로 순서를 설정하거나 그룹을 선택하세요.");
            return;
        }

        const chartW = w - cfg.padding.left - cfg.padding.right;
        const chartH = h - cfg.padding.top - cfg.padding.bottom;
        const cycle = this.state.cycle;
        const timeHorizon = cycle * 4;
        
        const daySelector = document.getElementById('tsd-day-plan');
        const dayIdx = (daySelector) ? parseInt(daySelector.value) : (STATE.currentGroupDayTypeIdx || 0);
        
        const axisEl = document.querySelector('input[name="tsd-axis"]:checked');
        const axis = axisEl ? axisEl.value : 'ew';

        // 구간별 주행시간 갱신
        this._updateTravelTimes();
        const travelTimes = this.state.travelTimes;

        // [최적화] MaxBand Brute-Force 계산 결과 캐싱 (파라미터 변경 시에만 전수 탐색 재수행)
        const cacheKey = `${axis}_${dayIdx}_${this.state.todIdx}_${cycle}_${Math.round(this.state.totalDist)}`;
        if (!this._bandCache || this._bandCacheKey !== cacheKey || this._bandCacheInvalid) {
            this._bandCache = {
                up: TSDAnalyzer.calculateBandwidth('up', axis, this.state.members, this.state.distances, this.state.totalDist, cycle, travelTimes, dayIdx, this.state.todIdx),
                down: TSDAnalyzer.calculateBandwidth('down', axis, this.state.members, this.state.distances, this.state.totalDist, cycle, travelTimes, dayIdx, this.state.todIdx)
            };
            this._bandCacheKey = cacheKey;
            this._bandCacheInvalid = false;
        }

        const bandUp = this._bandCache.up;
        const bandDown = this._bandCache.down;
        this.lastBandUp = bandUp;
        this.lastBandDown = bandDown;

        // 좌표 변환 헬퍼 (거리비례 vs 균등간격 모식도 완벽 지원)
        const xF = chartW / timeHorizon;
        this.state.viewOffsetT = 0;
        const tToX = (t) => cfg.padding.left + (t - this.state.viewOffsetT) * xF;
        const ringMargin = 20; // 듀얼 링이 클리핑되지 않도록 상하 여백 확보
        
        const isSchematic = (this.state.scaleMode === 'schematic');
        const numMembers = this.state.members.length;
        const getY = (idx, dist) => {
            if (isSchematic && numMembers > 1) {
                // 균등 간격(모식도): 상단(0번 교차로, Y 작음) ~ 하단(마지막 교차로, Y 큼)
                const norm = (numMembers - 1 - idx) / (numMembers - 1);
                return cfg.padding.top + ringMargin + norm * (chartH - ringMargin * 2);
            }
            // 실제 거리 비례
            return cfg.padding.top + ringMargin + (1 - dist / (this.state.totalDist || 1)) * (chartH - ringMargin * 2);
        };
        const distToY = (d, idx = 0) => getY(idx, d);

        // 클리핑
        ctx.save();
        ctx.beginPath();
        ctx.rect(cfg.padding.left, cfg.padding.top, chartW, chartH);
        ctx.clip();

        // 그리드
        ctx.strokeStyle = cfg.colors.grid; ctx.lineWidth = 1;
        for (let t = -cycle; t < timeHorizon + cycle; t += 20) {
            const x = tToX(t);
            ctx.beginPath(); ctx.moveTo(x, cfg.padding.top); ctx.lineTo(x, h - cfg.padding.bottom); ctx.stroke();
        }

        // 1) 듀얼 링 신호 바
        this.state.yCoords = [];
        this.state.members.forEach((j, i) => {
            const y = getY(i, this.state.distances[i]);
            this.state.yCoords.push({ id: j.id, y, idx: i });
            ctx.strokeStyle = 'rgba(0,0,0,0.06)';
            ctx.beginPath(); ctx.moveTo(cfg.padding.left, y); ctx.lineTo(w - cfg.padding.right, y); ctx.stroke();
            this.drawDualRingBars(j, y, chartW, timeHorizon, xF, dayIdx, axis);
        });

        // 2) 밴드/궤적 오버레이
        this.drawHybridBand('up', bandUp, timeHorizon, xF, tToX, getY, dayIdx, axis);
        this.drawHybridBand('down', bandDown, timeHorizon, xF, tToX, getY, dayIdx, axis);

        ctx.restore();

        // 3) 라벨 (선택 및 GIS 호버 하이라이트 반영 - 스마트 충돌 완화 & 모던 글래스모피즘 카드)
        const realYList = this.state.members.map((j, i) => getY(i, this.state.distances[i]));
        const topBound = cfg.padding.top + 16;
        const bottomBound = h - cfg.padding.bottom - 16;
        const labelYList = this._computeLabelYPositions(realYList, 34, topBound, bottomBound);
        this.state.labelCoords = [];

        this.state.members.forEach((j, i) => {
            const realY = realYList[i];
            const labelY = labelYList[i];
            this.state.labelCoords.push({ id: j.id, y: labelY, realY, idx: i });

            const pIdx = this.state.todIdx;
            const _effPlan = typeof getEffectiveDayPlan === "function" ? getEffectiveDayPlan(j, dayIdx, pIdx) : (j.dayPlans && j.dayPlans[dayIdx] ? j.dayPlans[dayIdx][pIdx] : null);
            const curOffset = _effPlan ? (_effPlan.offset || 0) : 0;
            const isSelected = (this.state.selectedJid === j.id);
            const isHovered = (this.state.hoveredJid === j.id);

            const cardX = 6;
            const cardW = cfg.padding.left - 14; // 여백 확보
            const cardH = 30; // 슬림 콤팩트 카드
            const cardY = labelY - 15;

            // 1. 유도선(Leader Line) 그리기: 라벨 카드 우측에서 실제 신호 바 좌측 연결
            ctx.save();
            const startX = cardX + cardW;
            const startY = labelY;
            const endX = cfg.padding.left;
            const endY = realY;

            ctx.beginPath();
            if (Math.abs(labelY - realY) > 2) {
                // 부드러운 베지어 곡선 연결선
                const cp1x = startX + (endX - startX) * 0.45;
                const cp1y = startY;
                const cp2x = startX + (endX - startX) * 0.55;
                const cp2y = endY;
                ctx.moveTo(startX, startY);
                ctx.bezierCurveTo(cp1x, cp1y, cp2x, cp2y, endX, endY);
                ctx.strokeStyle = isSelected ? '#38bdf8' : (isHovered ? '#fbbf24' : 'rgba(56, 189, 248, 0.4)');
                ctx.lineWidth = isSelected ? 1.6 : (isHovered ? 1.4 : 1.0);
                ctx.stroke();

                // 신호선 시작점 핀 포인트 점 찍기
                ctx.fillStyle = isSelected ? '#38bdf8' : (isHovered ? '#fbbf24' : '#0284c7');
                ctx.beginPath();
                ctx.arc(endX, endY, 2.5, 0, Math.PI * 2);
                ctx.fill();
            } else {
                // 높이 차이가 거의 없을 때 직선 연결
                ctx.moveTo(startX, startY);
                ctx.lineTo(endX, endY);
                ctx.strokeStyle = isSelected ? '#38bdf8' : (isHovered ? '#fbbf24' : 'rgba(148, 163, 184, 0.25)');
                ctx.lineWidth = isSelected ? 1.4 : 0.8;
                ctx.stroke();
            }
            ctx.restore();

            // 2. 라벨 카드 배경 렌더링 (모던 글래스모피즘 슬림 카드)
            ctx.save();
            ctx.beginPath();
            if (typeof ctx.roundRect === 'function') {
                ctx.roundRect(cardX, cardY, cardW, cardH, 5);
            } else {
                ctx.rect(cardX, cardY, cardW, cardH);
            }

            if (isSelected) {
                ctx.fillStyle = cfg.colors.cardSelBg || 'rgba(59, 130, 246, 0.16)';
                ctx.fill();
                ctx.strokeStyle = cfg.colors.cardSelBorder || '#60a5fa';
                ctx.lineWidth = 1.5;
                ctx.stroke();

                ctx.fillStyle = cfg.colors.cardSelBorder || '#60a5fa';
                ctx.fillRect(cardX, cardY, 3.5, cardH);
            } else if (isHovered) {
                ctx.fillStyle = cfg.colors.isLight ? '#fef3c7' : 'rgba(245, 158, 11, 0.20)';
                ctx.fill();
                ctx.strokeStyle = '#f59e0b';
                ctx.lineWidth = 1.3;
                ctx.stroke();

                ctx.fillStyle = '#f59e0b';
                ctx.fillRect(cardX, cardY, 3, cardH);
            } else {
                ctx.fillStyle = cfg.colors.cardBg || 'rgba(30, 41, 59, 0.65)';
                ctx.fill();
                ctx.strokeStyle = cfg.colors.cardBorder || 'rgba(148, 163, 184, 0.18)';
                ctx.lineWidth = 1;
                ctx.stroke();
            }

            // 1행: 교차로명
            ctx.textAlign = 'left';
            ctx.fillStyle = isSelected ? (cfg.colors.accent || '#60a5fa') : (isHovered ? '#d97706' : (cfg.colors.cardText || '#e2e8f0'));
            ctx.font = 'bold 11px "Outfit", "Inter", sans-serif';
            let name = j.name || j.id;
            if (name.length > 11) name = name.substring(0, 10) + '..';
            ctx.fillText(name, cardX + 8, cardY + 12.5);

            // 2행: 거리 표시 (좌측)
            ctx.fillStyle = cfg.colors.cardDistText || (isSchematic ? '#6ee7b7' : '#34d399');
            ctx.font = 'bold 9.5px "JetBrains Mono", monospace';
            ctx.fillText(`▸ ${Math.round(this.state.distances[i])}m`, cardX + 8, cardY + 24.5);

            // 2행: 오프셋 캡슐 뱃지 (우측 인라인 수납)
            const offW = 44;
            const offH = 13;
            const offX = cardX + cardW - offW - 6;
            const offY = cardY + 14;
            ctx.fillStyle = curOffset !== 0 ? 'rgba(245, 158, 11, 0.22)' : 'rgba(148, 163, 184, 0.12)';
            ctx.beginPath();
            if (typeof ctx.roundRect === 'function') {
                ctx.roundRect(offX, offY, offW, offH, 3);
            } else {
                ctx.rect(offX, offY, offW, offH);
            }
            ctx.fill();
            ctx.strokeStyle = curOffset !== 0 ? 'rgba(245, 158, 11, 0.55)' : 'rgba(148, 163, 184, 0.25)';
            ctx.lineWidth = 0.8;
            ctx.stroke();

            ctx.textAlign = 'center';
            const isAnchor = (this.state.anchorJid === j.id);
            const isLocked = (this.state.anchorLocked && isAnchor);
            ctx.fillStyle = isAnchor ? '#38bdf8' : (curOffset !== 0 ? '#fbbf24' : '#94a3b8');
            ctx.font = 'bold 9px "JetBrains Mono", monospace';
            const badgeText = `${isLocked ? '🔒' : (isAnchor ? '⚓' : '⊕')}${Math.round(curOffset)}s`;
            ctx.fillText(badgeText, offX + offW / 2, offY + 9.5);

            // 변경 전/후 비교 고스트 & 델타 배지
            if (this.state.showGhostOverlay !== false && this._offsetBaseline && this._offsetBaseline[j.id] !== undefined) {
                const baseOff = Number(this._offsetBaseline[j.id]) || 0;
                const diff = Math.round((curOffset - baseOff) * 10) / 10;
                if (diff !== 0) {
                    const diffTxt = `${diff > 0 ? '+' : ''}${diff}s`;
                    ctx.textAlign = 'left';
                    ctx.font = 'bold 8.5px "JetBrains Mono", monospace';
                    ctx.fillStyle = diff > 0 ? '#6ee7b7' : '#fca5a5';
                    ctx.fillText(diffTxt, cardX + 6, cardY + 24);

                    // 타임라인 상 기준(변경 전) 오프셋 수직 점선 마커
                    ctx.save();
                    ctx.setLineDash([3, 3]);
                    ctx.strokeStyle = 'rgba(251, 191, 36, 0.55)';
                    ctx.lineWidth = 1.2;
                    for (let rep = 0; rep <= Math.ceil(timeHorizon / cycle); rep++) {
                        const gx = tToX(baseOff + rep * cycle);
                        if (gx >= cfg.padding.left && gx <= w - cfg.padding.right) {
                            ctx.beginPath();
                            ctx.moveTo(gx, realY - 11);
                            ctx.lineTo(gx, realY + 11);
                            ctx.stroke();
                        }
                    }
                    ctx.restore();
                }
            }

            ctx.restore();
        });

        // 시간축 눈금 및 세로선 (주기 비율 기반)
        const subDivisions = 4; // 1/4 주기 단위
        const step = cycle / subDivisions;
        
        for (let t = 0; t <= timeHorizon; t += step) {
            const x = tToX(t);
            if (x >= cfg.padding.left && x <= w - cfg.padding.right) {
                const isCycleEnd = (Math.round(t) % cycle === 0);
                
                // 세로선
                if (isCycleEnd) {
                    ctx.strokeStyle = cfg.colors.gridMajor || 'rgba(96, 165, 250, 0.28)';
                    ctx.lineWidth = 1.5;
                } else {
                    ctx.strokeStyle = cfg.colors.grid || 'rgba(148, 163, 184, 0.12)';
                    ctx.lineWidth = 1;
                }
                ctx.beginPath();
                ctx.moveTo(x, cfg.padding.top);
                ctx.lineTo(x, h - cfg.padding.bottom + 6);
                ctx.stroke();

                // 텍스트 (실제 시간 표시 배지)
                ctx.textAlign = 'center';
                if (isCycleEnd) {
                    const cNum = Math.round(t / cycle);
                    // 타임 배지
                    ctx.fillStyle = cfg.colors.axisBadgeBg || 'rgba(96, 165, 250, 0.14)';
                    ctx.beginPath();
                    if (typeof ctx.roundRect === 'function') {
                        ctx.roundRect(x - 30, h - cfg.padding.bottom + 10, 60, 20, 4);
                    } else {
                        ctx.rect(x - 30, h - cfg.padding.bottom + 10, 60, 20);
                    }
                    ctx.fill();
                    ctx.strokeStyle = cfg.colors.axisBadgeBorder || 'rgba(96, 165, 250, 0.35)';
                    ctx.lineWidth = 1;
                    ctx.stroke();

                    ctx.fillStyle = cfg.colors.axisBadgeText || '#93c5fd';
                    ctx.font = 'bold 11px "JetBrains Mono", monospace';
                    ctx.fillText(`C${cNum} (${Math.round(t)}s)`, x, h - cfg.padding.bottom + 24);
                } else {
                    ctx.fillStyle = cfg.colors.axisText || '#64748b';
                    ctx.font = '10px "JetBrains Mono", monospace';
                    ctx.fillText(`${Math.round(t)}s`, x, h - cfg.padding.bottom + 22);
                }
            }
        }

        // 4) [신규] 차량군 주행 시뮬레이션 애니메이션 렌더링
        if (this.state.isPlatoonSimActive) {
            this.drawPlatoonVehicles(bandUp, bandDown, chartW, chartH, cfg, tToX, getY, timeHorizon, cycle, dayIdx, axis);
        }

        // 5) 실시간 연동 대역폭 & 효율 HUD 카드 렌더링
        this.drawTsdMetricsHUD(bandUp, bandDown, w, h, chartW, chartH, cfg);

        this.updateInfoText(bandUp, bandDown);
    },

    // ── [신규] 차량군(Platoon) 주행 및 대기행렬 실시간 시뮬레이션 렌더링 (신호 연동/적신호 정차 물리 모델) ──
    drawPlatoonVehicles(bandUp, bandDown, chartW, chartH, cfg, tToX, getY, timeHorizon, cycle, dayIdx, axis) {
        const ctx = this.ctx;
        const T_cur = this.state.simClock;
        const curX = tToX(T_cur);
        const members = this.state.members;
        const distances = this.state.distances;
        const speeds = this.state.segSpeeds;
        const pIdx = this.state.todIdx || 0;
        const N = members.length;
        if (N < 2 || !distances || distances.length < N) return;

        ctx.save();
        ctx.beginPath();
        ctx.rect(cfg.padding.left, cfg.padding.top, chartW, chartH);
        ctx.clip();

        // 1. 현재 타임라인 수직 스위퍼 광선 바
        if (curX >= cfg.padding.left && curX <= cfg.padding.left + chartW) {
            ctx.save();
            ctx.strokeStyle = 'rgba(56, 189, 248, 0.75)';
            ctx.lineWidth = 1.5;
            ctx.shadowColor = '#38bdf8';
            ctx.shadowBlur = 12;
            ctx.beginPath();
            ctx.moveTo(curX, cfg.padding.top);
            ctx.lineTo(curX, cfg.padding.top + chartH);
            ctx.stroke();

            // 상단 타임 배지
            ctx.shadowBlur = 0;
            ctx.fillStyle = '#0284c7';
            ctx.beginPath();
            if (typeof ctx.roundRect === 'function') {
                ctx.roundRect(curX - 26, cfg.padding.top - 22, 52, 18, 4);
            } else {
                ctx.rect(curX - 26, cfg.padding.top - 22, 52, 18);
            }
            ctx.fill();
            ctx.strokeStyle = '#38bdf8';
            ctx.lineWidth = 1;
            ctx.stroke();

            ctx.fillStyle = '#ffffff';
            ctx.font = 'bold 10px "JetBrains Mono", monospace';
            ctx.textAlign = 'center';
            ctx.fillText(`T:${Math.round(T_cur)}s`, curX, cfg.padding.top - 9);
            ctx.restore();
        }

        // 개별 차량 렌더링 헬퍼 (차체 캡슐 + 헤드라이트 + 모션 블러 트레일 + 적신호 정차 대기행렬)
        const drawCar = (curX, curY, prevX, prevY, isUp, isStopped, waitRem, m) => {
            if (curX < cfg.padding.left - 25 || curX > cfg.padding.left + chartW + 25) return;

            // 1) 주행 중일 때만 모션 블러 네온 궤적 꼬리 (Light Tail)
            if (!isStopped && prevX !== undefined && prevY !== undefined) {
                ctx.save();
                const tailGrad = ctx.createLinearGradient(prevX, prevY, curX, curY);
                const tailColor = isUp ? 'rgba(56, 189, 248, ' : 'rgba(74, 222, 128, ';
                tailGrad.addColorStop(0, tailColor + '0)');
                tailGrad.addColorStop(1, tailColor + '0.75)');
                ctx.strokeStyle = tailGrad;
                ctx.lineWidth = 3;
                ctx.lineCap = 'round';
                ctx.beginPath();
                ctx.moveTo(prevX, prevY);
                ctx.lineTo(curX, curY);
                ctx.stroke();
                ctx.restore();
            }

            // 2) 차량 본체
            ctx.save();
            ctx.translate(curX, curY);

            if (!isStopped) {
                // 주행 중: 전방 헤드라이트 빔
                const beamGrad = ctx.createRadialGradient(isUp ? 8 : -8, 0, 1, isUp ? 22 : -22, 0, 16);
                beamGrad.addColorStop(0, isUp ? 'rgba(56, 189, 248, 0.45)' : 'rgba(74, 222, 128, 0.45)');
                beamGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
                ctx.fillStyle = beamGrad;
                ctx.beginPath();
                ctx.arc(isUp ? 8 : -8, 0, 16, -Math.PI / 3, Math.PI / 3, !isUp);
                ctx.fill();
            }

            // 차체 (네온 발광 캡슐)
            ctx.shadowColor = isStopped ? '#ef4444' : (isUp ? '#38bdf8' : '#4ade80');
            ctx.shadowBlur = isStopped ? 14 : 10;
            ctx.fillStyle = isStopped ? '#b91c1c' : (isUp ? '#0284c7' : '#16a34a');
            ctx.strokeStyle = isStopped ? '#fca5a5' : '#ffffff';
            ctx.lineWidth = isStopped ? 1.5 : 1.2;

            ctx.beginPath();
            if (typeof ctx.roundRect === 'function') {
                ctx.roundRect(-8, -4.5, 16, 9, 3.5);
            } else {
                ctx.rect(-8, -4.5, 16, 9);
            }
            ctx.fill();
            ctx.stroke();

            // 윈도우 글래스
            ctx.shadowBlur = 0;
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(-3, -2.5, 6, 5);

            // 후방 브레이크등 (적신호 정차 시 강렬하게 점등)
            if (isStopped) {
                ctx.fillStyle = '#ff1744';
                ctx.fillRect(isUp ? -8 : 6, -4, 2.5, 8);
                // 브레이크등 발광 광원
                ctx.shadowColor = '#ff1744';
                ctx.shadowBlur = 8;
                ctx.fillRect(isUp ? -9 : 7, -3, 2, 6);
            }

            // 3) 적신호 정차 대기 시: 교차로 정지선 대기 뱃지 표시
            if (isStopped && waitRem !== undefined && m === 0) {
                ctx.shadowBlur = 0;
                ctx.fillStyle = 'rgba(239, 68, 68, 0.9)';
                ctx.beginPath();
                if (typeof ctx.roundRect === 'function') {
                    ctx.roundRect(10, -7, 44, 14, 3);
                } else {
                    ctx.rect(10, -7, 44, 14);
                }
                ctx.fill();
                ctx.strokeStyle = '#fca5a5';
                ctx.lineWidth = 0.8;
                ctx.stroke();

                ctx.fillStyle = '#ffffff';
                ctx.font = 'bold 8.5px "JetBrains Mono", monospace';
                ctx.textAlign = 'center';
                ctx.fillText(`대기 ${Math.ceil(waitRem)}s`, 32, 3);
            }

            ctx.restore();
        };

        // 2. 공통 소대 순회 헬퍼를 통한 상행/하행 차량군 일괄 렌더링 (리팩토링)
        TSDAnalyzer.forEachPlatoonVehicle({
            members, distances, speeds, axis, dayIdx, pIdx, cycle,
            T_cur, getY, bandUp, bandDown, trafficVolume: this.state.trafficVolume
        }, (st, isUp, m) => {
            const carX = tToX(T_cur);
            const prevX = st.isStopped ? carX : tToX(T_cur - 1.5);
            drawCar(carX, st.y, prevX, st.prevY, isUp, st.isStopped, st.waitTimeRem, m);
        });

        // 4. 연동 대역(Band) 내부 연속 광자 펄스 (Band Flow Photons)
        // 유효한 녹색 연동 대역 내에서만 빛을 발하며 대각선으로 진행
        const totalTT = this.state.travelTimes[N - 1] || 1;
        const numPhotons = 8;
        const cycleProgress = ((T_cur % cycle) + cycle) % cycle / cycle;

        if (bandUp && bandUp.width > 0) {
            ctx.save();
            ctx.fillStyle = 'rgba(56, 189, 248, 0.85)';
            ctx.shadowColor = '#38bdf8';
            ctx.shadowBlur = 8;
            for (let rep = -1; rep <= 4; rep++) {
                for (let p = 0; p < numPhotons; p++) {
                    const frac = (p / numPhotons + cycleProgress) % 1.0;
                    const tau = frac * totalTT;
                    const depT = rep * cycle + bandUp.start + bandUp.width * 0.5;
                    const t = depT + tau;
                    // 보간 Y
                    let i = 0;
                    while (i < N - 2 && this.state.travelTimes[i + 1] < tau) i++;
                    const t0 = this.state.travelTimes[i], t1 = this.state.travelTimes[i + 1];
                    const ratio = (t1 > t0) ? Math.min(1, Math.max(0, (tau - t0) / (t1 - t0))) : 0;
                    const d = distances[i] + ratio * (distances[i + 1] - distances[i]);
                    const y = getY(i + ratio, d);

                    const x = tToX(t);
                    if (x >= cfg.padding.left && x <= cfg.padding.left + chartW) {
                        ctx.beginPath();
                        ctx.arc(x, y, 2.5, 0, Math.PI * 2);
                        ctx.fill();
                    }
                }
            }
            ctx.restore();
        }

        if (bandDown && bandDown.width > 0) {
            ctx.save();
            ctx.fillStyle = 'rgba(74, 222, 128, 0.85)';
            ctx.shadowColor = '#4ade80';
            ctx.shadowBlur = 8;
            for (let rep = -1; rep <= 4; rep++) {
                for (let p = 0; p < numPhotons; p++) {
                    const frac = (p / numPhotons + cycleProgress) % 1.0;
                    const tau = frac * totalTT;
                    const depT = rep * cycle + bandDown.start + bandDown.width * 0.5;
                    const t = depT + tau;
                    let i = 0;
                    while (i < N - 2 && this.state.travelTimes[i + 1] < tau) i++;
                    const t0 = this.state.travelTimes[i], t1 = this.state.travelTimes[i + 1];
                    const ratio = (t1 > t0) ? Math.min(1, Math.max(0, (tau - t0) / (t1 - t0))) : 0;
                    const d = distances[i] + ratio * (distances[i + 1] - distances[i]);
                    const downNodeIdx = (N - 1) - (i + ratio);
                    const y = getY(downNodeIdx, distances[N - 1] - d);

                    const x = tToX(t);
                    if (x >= cfg.padding.left && x <= cfg.padding.left + chartW) {
                        ctx.beginPath();
                        ctx.arc(x, y, 2.5, 0, Math.PI * 2);
                        ctx.fill();
                    }
                }
            }
            ctx.restore();
        }

        ctx.restore(); // 클리핑 해제
    },

    // ── 차량군 시뮬레이션 루프 컨트롤러 ──
    togglePlatoonAnimation() {
        if (!this.state.members || this.state.members.length < 2) {
            window.SigmaUX.toast("시공도 차량군 주행 시뮬레이션을 실행할 연동 교차로(2개 이상)를 먼저 선택하십시오.", 'warning', 4200);
            return;
        }
        this.state.isPlatoonSimActive = !this.state.isPlatoonSimActive;
        const btn = document.getElementById('btn-tsd-platoon');
        const icon = document.getElementById('tsd-platoon-icon');
        const txt = document.getElementById('tsd-platoon-text');
        
        if (this.state.isPlatoonSimActive) {
            if (btn) {
                btn.style.background = 'linear-gradient(135deg, #0284c7 0%, #2563eb 100%)';
                btn.style.color = '#ffffff';
                btn.style.borderColor = '#38bdf8';
                btn.style.boxShadow = '0 0 12px rgba(56, 189, 248, 0.6)';
            }
            if (icon) icon.innerText = '⏸';
            if (txt) txt.innerText = '주행 정지';
            this.state.lastSimTimestamp = performance.now();
            if (window.MapPlatoonRenderer) window.MapPlatoonRenderer.start();
            this.startPlatoonLoop();
        } else {
            if (btn) {
                btn.style.background = 'rgba(56, 189, 248, 0.15)';
                btn.style.color = '#38bdf8';
                btn.style.borderColor = 'rgba(56, 189, 248, 0.35)';
                btn.style.boxShadow = 'none';
            }
            if (icon) icon.innerText = '▶';
            if (txt) txt.innerText = '차량군 주행';
            if (window.MapPlatoonRenderer) window.MapPlatoonRenderer.stop();
            this.stopPlatoonLoop();
            this.render(); // 정지 시 잔상 클리어
        }
    },

    startPlatoonLoop() {
        if (this.animFrameId) cancelAnimationFrame(this.animFrameId);
        const loop = (ts) => {
            if (!this.state.isPlatoonSimActive) return;
            if (typeof document !== 'undefined' && document.hidden) {
                this.state.lastSimTimestamp = ts;
                this.animFrameId = requestAnimationFrame(loop);
                return;
            }
            const delta = Math.min(0.05, (ts - this.state.lastSimTimestamp) / 1000);
            this.state.lastSimTimestamp = ts;

            // [신규] 신호등 시뮬레이터 실행 중인 경우 시계 자동 동기화 (1:1 실시간 매핑)
            const preciseSimTime = (typeof window.getPreciseSignalSimTime === 'function') ? window.getPreciseSignalSimTime() : null;
            const isSignalSimActive = !!(window.STATE && (window.STATE.simTimer || window.STATE.isSimRunning));

            if (isSignalSimActive && preciseSimTime !== null) {
                // 신호등 시뮬레이터의 현재 시각(t)을 주기(cycle * 4) 기준으로 1:1 완벽 동기화
                const cycle = this.state.cycle || 100;
                this.state.simClock = ((preciseSimTime % (cycle * 4)) + (cycle * 4)) % (cycle * 4);
            } else {
                // 독립 모드 시 가상 시계 진행 (실시간 4배속으로 부드러운 순환)
                const speedMultiplier = 4.0;
                this.state.simClock += delta * speedMultiplier;
                const timeHorizon = (this.state.cycle || 100) * 4;
                if (this.state.simClock > timeHorizon) {
                    this.state.simClock = 0;
                }
            }

            try {
                this.render();

                // [신규] 메인 지도 상의 차량군 애니메이션 1:1 실시간 동기화
                if (window.MapPlatoonRenderer && window.MapPlatoonRenderer.isActive) {
                    window.MapPlatoonRenderer.render(this.state.simClock, this);
                }
            } catch (err) {
                console.error('[PlatoonLoop Error]', err);
            }

            this.animFrameId = requestAnimationFrame(loop);
        };
        this.animFrameId = requestAnimationFrame(loop);
    },

    stopPlatoonLoop() {
        if (this.animFrameId) {
            cancelAnimationFrame(this.animFrameId);
            this.animFrameId = null;
        }
        if (window.MapPlatoonRenderer) {
            window.MapPlatoonRenderer.stop();
        }
    },

    // ── 실시간 연동 대역폭 & 효율 메트릭 업데이트 (상단 분리형 HTML 스트립 연동, 캔버스 가림 원천 해결) ──
    drawTsdMetricsHUD(bandUp, bandDown, w, h, chartW, chartH, cfg) {
        const cycle = this.state.cycle || 100;
        const upW = bandUp ? (bandUp.width || 0) : 0;
        const downW = bandDown ? (bandDown.width || 0) : 0;
        const upEff = cycle > 0 ? (upW / cycle * 100).toFixed(1) : "0.0";
        const downEff = cycle > 0 ? (downW / cycle * 100).toFixed(1) : "0.0";
        const totEff = cycle > 0 ? ((upW + downW) / (2 * cycle) * 100).toFixed(1) : "0.0";
        const isSchematic = (this.state.scaleMode === 'schematic');

        // 1) 상단 분리형 HTML 메트릭 스트립 바 업데이트
        const elTot = document.getElementById('tsd-metric-tot');
        if (elTot) {
            elTot.innerText = `${totEff}%`;
            elTot.style.color = totEff > 30 ? '#38bdf8' : (totEff > 0 ? '#34d399' : '#f43f5e');
        }
        const elUp = document.getElementById('tsd-metric-up');
        if (elUp) elUp.innerText = `${upW.toFixed(1)}s`;
        const elUpPct = document.getElementById('tsd-metric-up-pct');
        if (elUpPct) elUpPct.innerText = `(${upEff}%)`;

        const elDown = document.getElementById('tsd-metric-down');
        if (elDown) elDown.innerText = `${downW.toFixed(1)}s`;
        const elDownPct = document.getElementById('tsd-metric-down-pct');
        if (elDownPct) elDownPct.innerText = `(${downEff}%)`;

        const elCycle = document.getElementById('tsd-metric-cycle');
        if (elCycle) elCycle.innerText = `C: ${cycle}s`;

        const elNodes = document.getElementById('tsd-metric-nodes');
        if (elNodes) {
            const vUp = bandUp ? (bandUp.validCount || 0) : 0;
            const vDown = bandDown ? (bandDown.validCount || 0) : 0;
            const total = this.state.members ? this.state.members.length : 0;
            elNodes.innerText = `${Math.max(vUp, vDown)}/${total}개`;
        }

        const elMode = document.getElementById('tsd-metric-mode');
        if (elMode) {
            elMode.innerText = isSchematic ? '균등모식도' : '거리비례';
            elMode.style.color = isSchematic ? '#6ee7b7' : '#38bdf8';
            elMode.style.borderColor = isSchematic ? 'rgba(110, 231, 183, 0.35)' : 'rgba(56, 189, 248, 0.35)';
        }

        // [핵심] 시공도 그래픽을 덮어 가리던 캔버스 내부 HUD 오버레이는 렌더링하지 않음!
    },

    // ── 듀얼 링(Dual-Ring) ──
    drawDualRingBars(j, y, chartW, timeHorizon, xF, dayIdx, axis) {
        const pIdx = this.state.todIdx, cycle = this.state.cycle;
        const tod = typeof getEffectiveDayPlan === "function" ? getEffectiveDayPlan(j, dayIdx, pIdx) : ((j.dayPlans && j.dayPlans[dayIdx]) ? j.dayPlans[dayIdx][pIdx] : null);
        if (!tod) return;
        const offset = tod.offset || 0;

        const sm = typeof getEffectiveSignalMap === "function" ? getEffectiveSignalMap(j, dayIdx, pIdx) : ((j.signalMaps && j.signalMaps[((j.dayPlanMapIds && j.dayPlanMapIds[dayIdx]) ? j.dayPlanMapIds[dayIdx] : 0)]) ? j.signalMaps[((j.dayPlanMapIds && j.dayPlanMapIds[dayIdx]) ? j.dayPlanMapIds[dayIdx] : 0)] : null);
        if (!sm) return;

        const proceedMovs = (axis === 'ew') ? [2, 6] : [4, 8];  // 진행 가능
        const blockedMovs = (axis === 'ew') ? [4, 8] : [2, 6];  // 진행 불가(교차 방향)
        const ringH = 10, gap = 0.5;
        const ctx = this.ctx, cfg = this.config;

        // 배경
        ctx.fillStyle = cfg.colors.barTrackBg || 'rgba(30, 41, 59, 0.7)';
        ctx.fillRect(cfg.padding.left, y - ringH - gap - 1, chartW, (ringH + gap) * 2 + 2);

        const drawRing = (splits, yellows, movs, isBottom) => {
            if (!splits || splits.length === 0) return;
            const yPos = isBottom ? (y + gap) : (y - gap - ringH);
            let currentT = 0;

            // [개선] 다음 활성 현시(마지막 현시는 첫 활성 현시로 래핑)가 동일 이동류인지 체크 (연속 등화)
            const activeIdxs = [];
            for (let k = 0; k < splits.length; k++) {
                if ((splits[k] || 0) > 0) activeIdxs.push(k);
            }
            splits.forEach((splitTime, idx) => {
                if (splitTime <= 0) { currentT += splitTime; return; }
                const yellowTime = (yellows && yellows[idx]) ? yellows[idx] : 0;
                const greenTime = Math.max(0, splitTime - yellowTime);
                const curMov = (movs && movs[idx]) ? movs[idx] : 0;
                
                const posInActive = activeIdxs.indexOf(idx);
                const nextActiveIdx = (posInActive !== -1 && activeIdxs.length > 0)
                    ? activeIdxs[(posInActive + 1) % activeIdxs.length]
                    : -1;
                const nextMov = (nextActiveIdx !== -1 && movs && movs[nextActiveIdx] !== undefined) ? movs[nextActiveIdx] : -1;
                const isContinuous = (curMov !== 0 && curMov === nextMov);

                for (let rep = -3; rep <= 3; rep++) {
                    const t0 = offset + currentT + rep * cycle - this.state.viewOffsetT;
                    const xS = cfg.padding.left + t0 * xF;
                    const xG = cfg.padding.left + (t0 + greenTime) * xF;
                    const xE = cfg.padding.left + (t0 + splitTime) * xF;

                    if (xE < cfg.padding.left || xS > cfg.padding.left + chartW) continue;

                    if (proceedMovs.includes(curMov)) {
                        // 진행 가능 이동류: 테마 색(상단 에메랄드 / 하단 소프트 블루) + 황색
                        ctx.fillStyle = isBottom ? (cfg.colors.proceedBottom || '#3b82f6') : (cfg.colors.proceedTop || '#10b981');
                        if (isContinuous) {
                            // 연속 현시인 경우 황색 무시하고 전체 녹색
                            this.drawSegment(xS, yPos, xE - xS, ringH);
                        } else {
                            this.drawSegment(xS, yPos, xG - xS, ringH);
                            if (yellowTime > 0) {
                                ctx.fillStyle = cfg.colors.yellow || '#f59e0b';
                                this.drawSegment(xG, yPos, xE - xG, ringH);
                            }
                        }
                    } else if (blockedMovs.includes(curMov)) {
                        // 교차 방향 이동류: 테마 색(다크는 톤다운 그레이, 라이트는 로즈)
                        ctx.fillStyle = cfg.colors.blocked || 'rgba(148, 163, 184, 0.42)';
                        this.drawSegment(xS, yPos, xE - xS, ringH);
                    } else if (curMov >= 1 && curMov <= 8) {
                        // 기타 차량(좌회전 등)
                        ctx.fillStyle = cfg.colors.otherMov || '#a78bfa';
                        if (isContinuous) {
                            this.drawSegment(xS, yPos, xE - xS, ringH);
                        } else {
                            this.drawSegment(xS, yPos, xG - xS, ringH);
                            if (yellowTime > 0) {
                                ctx.fillStyle = cfg.colors.yellow || '#f59e0b';
                                this.drawSegment(xG, yPos, xE - xG, ringH);
                            }
                        }
                    } else {
                        // 보행자/미설정
                        ctx.fillStyle = cfg.colors.isLight ? 'rgba(225, 29, 72, 0.25)' : 'rgba(148, 163, 184, 0.25)';
                        this.drawSegment(xS, yPos, xE - xS, ringH);
                    }

                    const segW = xE - xS;
                    if (segW > 14) this.drawPhaseArrow(xS + segW / 2, yPos + ringH / 2, curMov);
                    
                    // 툴팁용 hit region 등록
                    const dX = Math.max(cfg.padding.left, xS);
                    const dW = Math.min(cfg.padding.left + chartW, xE) - dX;
                    if (dW > 0 && this.state.hitRegions) {
                        this.state.hitRegions.push({
                            x: dX, y: yPos, w: dW, h: ringH,
                            mov: curMov, split: splitTime, green: greenTime, yellow: yellowTime
                        });
                    }

                    ctx.fillStyle = 'rgba(255,255,255,0.22)';
                    ctx.fillRect(xE - 0.5, yPos, 1, ringH);
                }
                currentT += splitTime;
            });
        };

        drawRing(tod.splitA, sm.yellowA, sm.movA, false);
        drawRing(tod.splitB, sm.yellowB, sm.movB, true);

        // Barrier 구분선
        ctx.strokeStyle = 'rgba(0,0,0,0.12)';
        ctx.setLineDash([2, 3]);
        ctx.beginPath(); ctx.moveTo(cfg.padding.left, y); ctx.lineTo(cfg.padding.left + chartW, y); ctx.stroke();
        ctx.setLineDash([]);
    },

    // ── 하이브리드 밴드/궤적 렌더링 ──
    drawHybridBand(dir, band, timeHorizon, xF, tToX, getY, dayIdx, axis) {
        const ctx = this.ctx, cfg = this.config, cycle = this.state.cycle;
        const members = this.state.members, distances = this.state.distances, totalDist = this.state.totalDist;
        const isUp = (dir === 'up');
        const distToY = (d, nodeIdx = 0) => getY(nodeIdx, d); // [안전 장치] 거리->Y 호환 헬퍼

        if (band.width > 0) {
            // ── 연동폭 밴드 폴리곤 ──
            const fillColor = isUp ? cfg.colors.bandUp : cfg.colors.bandDown;
            const strokeColor = isUp ? cfg.colors.bandUpStroke : cfg.colors.bandDownStroke;

            for (let rep = -3; rep <= 3; rep++) {
                const startT = band.start + rep * cycle;
                const fwdPts = [], bwdPts = [];

                // UP: 하단(1번)→상단 순서, DOWN: 상단(마지막)→하단 순서
                const indices = isUp
                    ? members.map((_, i) => i)
                    : members.map((_, i) => i).reverse();

                const totalTT = this.state.travelTimes[this.state.travelTimes.length - 1] || 1;

                for (const i of indices) {
                    const dist = distances[i];
                    const travel = isUp ? this.state.travelTimes[i] : (totalTT - this.state.travelTimes[i]);
                    const y = getY(i, dist);
                    fwdPts.push({ x: tToX(startT + travel), y });
                    bwdPts.push({ x: tToX(startT + band.width + travel), y });
                }

                ctx.fillStyle = fillColor;
                ctx.beginPath();
                fwdPts.forEach((p, i) => i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y));
                for (let i = bwdPts.length - 1; i >= 0; i--) ctx.lineTo(bwdPts[i].x, bwdPts[i].y);
                ctx.closePath();
                ctx.fill();

                // 윤곽선 (방향 기준점에서 출발)
                ctx.strokeStyle = strokeColor; ctx.lineWidth = 1.5;
                ctx.beginPath();
                fwdPts.forEach((p, i) => i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y));
                ctx.stroke();
                ctx.beginPath();
                bwdPts.forEach((p, i) => i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y));
                ctx.stroke();
            }
        } else {
            // ── 비연동: 궤적선 + 정차 표현 ──
            const pIdx = this.state.todIdx;
            const trajColor = isUp ? cfg.colors.trajUp : cfg.colors.trajDown;
            const sortedIdx = isUp
                ? members.map((_, i) => i)
                : members.map((_, i) => i).reverse();

            for (let rep = -1; rep <= 2; rep++) {
                const totalTT = this.state.travelTimes[this.state.travelTimes.length - 1] || 1;
                const baseT = rep * cycle + 10;

                ctx.beginPath(); ctx.strokeStyle = trajColor; ctx.lineWidth = 1.5;
                
                // 첫 시작점 설정
                const firstIdx = sortedIdx[0];
                const firstTravel = isUp ? this.state.travelTimes[firstIdx] : (totalTT - this.state.travelTimes[firstIdx]);
                ctx.moveTo(tToX(baseT + firstTravel), getY(firstIdx, distances[firstIdx]));

                for (const idx of sortedIdx) {
                    const nodeDist = distances[idx];
                    const travel = isUp ? this.state.travelTimes[idx] : (totalTT - this.state.travelTimes[idx]);
                    let t = baseT + travel;
                    ctx.lineTo(tToX(t), getY(idx, nodeDist));

                    const gList = TSDAnalyzer.getGreenWindow(members[idx], axis, dir, dayIdx, pIdx, cycle);
                    const g = (Array.isArray(gList) && gList.length > 0) ? gList[0] : null;
                    if (!g) continue;

                    const arr = ((t % cycle) + cycle) % cycle;
                    const gS = g.gStart, gE = (gS + g.gLen) % cycle;
                    const isGreen = (gS < gE) ? (arr >= gS && arr < gE) : (arr >= gS || arr < gE);

                    if (!isGreen) {
                        ctx.stroke();
                        let wait;
                        if (gS < gE) {
                            wait = (arr < gS) ? (gS - arr) : (cycle - arr + gS);
                        } else {
                            wait = (arr >= gE && arr < gS) ? (gS - arr) : 0;
                        }
                        if (wait <= 0) wait = 1;

                        // 정차 대기선
                        ctx.beginPath(); ctx.strokeStyle = cfg.colors.wait; ctx.lineWidth = 2;
                        ctx.setLineDash([3, 2]);
                        ctx.moveTo(tToX(t), getY(idx, nodeDist));
                        t += wait;
                        ctx.lineTo(tToX(t), getY(idx, nodeDist));
                        ctx.stroke(); ctx.setLineDash([]);

                        ctx.fillStyle = cfg.colors.wait;
                        ctx.beginPath(); ctx.arc(tToX(t - wait), getY(idx, nodeDist), 3, 0, Math.PI * 2); ctx.fill();

                        ctx.beginPath(); ctx.strokeStyle = trajColor; ctx.lineWidth = 1.5;
                        ctx.moveTo(tToX(t), getY(idx, nodeDist));
                    }
                }
                ctx.stroke();
            }
        }
    },

    // ── 유틸리티 ──
    drawPhaseArrow(x, y, m) {
        if (m <= 0) return;
        this.ctx.save();
        this.ctx.fillStyle = '#ffffff';
        this.ctx.font = 'bold 10px "JetBrains Mono", monospace';
        this.ctx.textAlign = 'center'; this.ctx.textBaseline = 'middle';
        
        // Add text stroke for better visibility
        this.ctx.strokeStyle = 'rgba(0,0,0,0.7)';
        this.ctx.lineWidth = 2;
        this.ctx.strokeText(m >= 100 ? 'W' : m, x, y);
        this.ctx.fillText(m >= 100 ? 'W' : m, x, y);
        this.ctx.restore();
    },

    drawSegment(x, y, w, h) {
        if (w <= 0) return;
        const left = this.config.padding.left;
        const right = this.canvas.width / (window.devicePixelRatio || 1) - this.config.padding.right;
        const dX = Math.max(left, x);
        const dW = Math.min(right, x + w) - dX;
        if (dW > 0) this.ctx.fillRect(dX, y, dW, h);
    },

    drawMessage(msg) {
        const dpr = window.devicePixelRatio || 1;
        this.ctx.fillStyle = '#888'; this.ctx.font = this.config.font.base; this.ctx.textAlign = 'center';
        this.ctx.fillText(msg, this.canvas.width / (2 * dpr), this.canvas.height / (2 * dpr));
    },

    updateInfoText(bandUp, bandDown) {
        const info = document.getElementById('tsd-info-text');
        if (!info || this.state.members.length < 2) return;
        const c = this.state.cycle;
        const effUp = Math.round((bandUp.width / c) * 100);
        const effDown = Math.round((bandDown.width / c) * 100);
        const speed = document.getElementById('tsd-speed').value || '50';
        const total = this.state.members.length;
        const vUp = bandUp.validCount || 0;
        const vDown = bandDown.validCount || 0;

        const upLabel = bandUp.width > 0
            ? `<b>${Math.round(bandUp.width)}s (${effUp}%)</b>`
            : `<span style="color:${this.config.colors.wait}">비연동</span>`;
        const downLabel = bandDown.width > 0
            ? `<b>${Math.round(bandDown.width)}s (${effDown}%)</b>`
            : `<span style="color:${this.config.colors.wait}">비연동</span>`;

        const dayIdx = (document.getElementById('tsd-day-plan')) ? parseInt(document.getElementById('tsd-day-plan').value) : (STATE.currentGroupDayTypeIdx || 0);
        const dayNo = dayIdx + 1;
        const planNo = (this.state.todIdx || 0) + 1;

        info.innerHTML = `
            <div style="background:rgba(100,181,246,0.15); color:#64b5f6; padding:2px 6px; border-radius:4px; font-size:10px;">[계획 ${dayNo} #${planNo}]</div>
            <div style="display:flex; align-items:center; gap:3px;"><span style="color:${this.config.trajectories.up}">●</span> 상:${upLabel}</div>
            <div style="display:flex; align-items:center; gap:3px;"><span style="color:${this.config.trajectories.down}">●</span> 하:${downLabel}</div>
            <div style="color:#aaa;">C:<span style="color:#fff;">${c}</span></div>
            <div style="color:#aaa;">V:<span style="color:#fff;">${speed}</span></div>
            <div style="opacity:0.6; font-size:9px;">${Math.max(vUp, vDown)}/${total}개</div>
        `;
    },

    // ── [신규 확장 메서드군] ──

    exportEngineeringDiagram() {
        if (!this.state.members || this.state.members.length < 2) {
            window.SigmaUX.toast("내보낼 시공도 데이터가 없습니다. 교차로가 2개 이상인 그룹을 먼저 선택하세요.", 'warning', 4200);
            return;
        }

        const origCanvas = document.getElementById('tsd-canvas');
        if (!origCanvas) return;

        // 고해상도 오프스크린 캔버스 (1920x1080 Full HD)
        const expCanvas = document.createElement('canvas');
        const expW = 1920;
        const expH = 1080;
        expCanvas.width = expW;
        expCanvas.height = expH;
        const expCtx = expCanvas.getContext('2d');

        // 1. 도면 배경 (Editorial Light / 보고서·PDF 출력 전용 테마)
        const light = this.themes.editorialLight;
        expCtx.fillStyle = light.bg;
        expCtx.fillRect(0, 0, expW, expH);

        // 2. 상단 엔지니어링 타이틀 블록 (플랫 1px 윤곽선)
        expCtx.fillStyle = '#ffffff';
        expCtx.fillRect(24, 20, expW - 48, 80);
        expCtx.strokeStyle = '#cbd5e1';
        expCtx.lineWidth = 1.5;
        expCtx.strokeRect(24, 20, expW - 48, 80);

        expCtx.fillStyle = '#0f172a';
        expCtx.font = 'bold 22px "Outfit", "Inter", sans-serif';
        expCtx.textAlign = 'left';
        expCtx.fillText('SIGMA 2.0 — 연동 시공도 분석 도면 (Time-Space Diagram)', 45, 54);

        const group = STATE.groups[this.state.gid];
        const gName = group ? (group.name || `그룹 ${group.id}`) : `그룹 ${this.state.gid}`;
        const daySelector = document.getElementById('tsd-day-plan');
        const dayName = daySelector ? daySelector.options[daySelector.selectedIndex]?.text : '일계획 1';
        const timeSelector = document.getElementById('tsd-time-slot');
        const timeName = timeSelector ? timeSelector.options[timeSelector.selectedIndex]?.text : '기본 시간대';
        const speed = document.getElementById('tsd-speed')?.value || '50';
        const cycle = this.state.cycle || 100;
        const modeText = this.state.scaleMode === 'schematic' ? '모식도(균등간격)' : '실제 거리비례';
        const nowStr = new Date().toLocaleString('ko-KR');

        expCtx.fillStyle = '#475569';
        expCtx.font = '13px "JetBrains Mono", monospace';
        expCtx.fillText(`[분석대상: ${gName}]  |  [계획: ${dayName} - ${timeName}]  |  [주기: ${cycle}s]  |  [속도: ${speed}km/h]  |  [스케일: ${modeText}]  |  [출력: ${nowStr}]`, 45, 82);

        // 3. 메인 시공도를 라이트 테마로 임시 전환해 고해상도 직접 렌더링
        const diagX = 24;
        const diagY = 114;
        const diagW = expW - 48;
        const diagH = expH - 144;

        const savedColors = this.config.colors;
        const savedCanvas = this.canvas;
        const savedCtx = this.ctx;
        try {
            const tempCanvas = document.createElement('canvas');
            const tempParent = { clientWidth: diagW, clientHeight: diagH };
            Object.defineProperty(tempCanvas, 'parentElement', { value: tempParent });
            tempCanvas.width = diagW;
            tempCanvas.height = diagH;
            this.canvas = tempCanvas;
            this.ctx = tempCanvas.getContext('2d');
            this.config.colors = Object.assign({}, light);
            this.render();
            expCtx.drawImage(tempCanvas, diagX, diagY, diagW, diagH);
        } finally {
            this.config.colors = savedColors;
            this.canvas = savedCanvas;
            this.ctx = savedCtx;
            this.render();
        }

        // 도면 외곽 테두리
        expCtx.strokeStyle = '#cbd5e1';
        expCtx.lineWidth = 1;
        expCtx.strokeRect(diagX, diagY, diagW, diagH);

        // 하단 서명 및 워터마크
        expCtx.fillStyle = '#64748b';
        expCtx.font = '11px "Outfit", sans-serif';
        expCtx.textAlign = 'right';
        expCtx.fillText('Generated by SIGMA Traffic Signal Coordination Engine (v3.2)', expW - 35, expH - 10);

        // 4. 자동 다운로드 트리거
        const link = document.createElement('a');
        link.download = `TSD_${gName.replace(/\s+/g, '_')}_${dayName}_${Date.now()}.png`;
        link.href = expCanvas.toDataURL('image/png');
        link.click();
    }
});
