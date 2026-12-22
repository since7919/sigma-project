/**
 * ==============================================================================
 * SIGMA_SIM - 통합 UX · 미저장 이탈방지 · 세션 관리자 인증 모듈
 * ==============================================================================
 * @file sigma_ux.js
 * @description
 * 1. SigmaUX.toast / window.showToast : 비차단 스택 토스트 알림
 * 2. SigmaUX.dirty : 미저장 변경 감지 배지 및 beforeunload 이탈 방지 가드
 * 3. SigmaUX.verifyAdminPassword : 세션 캐시 + 인앱 비밀번호 모달 (네이티브 prompt 대체)
 * ==============================================================================
 */
(function (root) {
    'use strict';

    const SESSION_PW_KEY = 'sigma_verified_admin_pw_v1';
    const dirtyAreas = new Map(); // areaKey -> label

    function ensureStyles() {
        if (typeof document === 'undefined' || document.getElementById('sigma-ux-styles')) return;
        const style = document.createElement('style');
        style.id = 'sigma-ux-styles';
        style.textContent = `
            #sigma-toast-container {
                position: fixed;
                right: 18px;
                bottom: 18px;
                z-index: 99999;
                display: flex;
                flex-direction: column;
                gap: 8px;
                pointer-events: none;
                max-width: 360px;
            }
            .sigma-toast-item {
                pointer-events: auto;
                background: rgba(15, 23, 42, 0.95);
                border: 1px solid rgba(56, 189, 248, 0.45);
                border-left-width: 4px;
                color: #f1f5f9;
                padding: 10px 14px;
                border-radius: 6px;
                font-size: 12px;
                line-height: 1.45;
                box-shadow: 0 8px 24px rgba(0, 0, 0, 0.45);
                backdrop-filter: blur(8px);
                opacity: 0;
                transform: translateY(10px);
                transition: opacity 0.18s ease, transform 0.18s ease;
            }
            .sigma-toast-item.show { opacity: 1; transform: translateY(0); }
            .sigma-toast-item.is-success { border-color: rgba(16, 185, 129, 0.55); border-left-color: #10b981; }
            .sigma-toast-item.is-warning { border-color: rgba(245, 158, 11, 0.55); border-left-color: #f59e0b; }
            .sigma-toast-item.is-error { border-color: rgba(239, 68, 68, 0.65); border-left-color: #ef4444; }
            #sigma-dirty-pill {
                position: fixed;
                left: 50%;
                bottom: 14px;
                transform: translateX(-50%);
                z-index: 99990;
                display: none;
                align-items: center;
                gap: 8px;
                padding: 5px 12px;
                border-radius: 999px;
                background: rgba(120, 53, 15, 0.92);
                border: 1px solid rgba(251, 191, 36, 0.65);
                color: #fef3c7;
                font-size: 11px;
                font-weight: 700;
                box-shadow: 0 6px 20px rgba(0, 0, 0, 0.45);
            }
            .sigma-modal-backdrop {
                position: fixed;
                inset: 0;
                z-index: 100000;
                background: rgba(2, 6, 23, 0.72);
                backdrop-filter: blur(4px);
                display: flex;
                align-items: center;
                justify-content: center;
            }
            .sigma-modal-box {
                width: 390px;
                max-width: 92vw;
                background: #0f172a;
                border: 1px solid rgba(56, 189, 248, 0.4);
                border-radius: 10px;
                padding: 18px 20px;
                color: #f1f5f9;
                box-shadow: 0 18px 40px rgba(0, 0, 0, 0.6);
            }
            .sigma-modal-input {
                width: 100%;
                box-sizing: border-box;
                padding: 8px 10px;
                margin-top: 10px;
                background: #1e293b;
                border: 1px solid #475569;
                border-radius: 5px;
                color: #fff;
                font-size: 13px;
                outline: none;
            }
            .sigma-modal-input:focus { border-color: #38bdf8; }
        `;
        document.head.appendChild(style);
    }

    function toast(message, type = 'info', durationMs = 3200) {
        if (typeof document === 'undefined') return;
        ensureStyles();
        let container = document.getElementById('sigma-toast-container');
        if (!container) {
            container = document.createElement('div');
            container.id = 'sigma-toast-container';
            document.body.appendChild(container);
        }
        const el = document.createElement('div');
        el.className = `sigma-toast-item is-${type || 'info'}`;
        el.textContent = String(message || '');
        container.appendChild(el);
        requestAnimationFrame(() => el.classList.add('show'));
        setTimeout(() => {
            el.classList.remove('show');
            setTimeout(() => { if (el.parentNode) el.parentNode.removeChild(el); }, 200);
        }, Math.max(1200, durationMs));
    }

    function renderDirtyPill() {
        if (typeof document === 'undefined' || !document.body) return;
        ensureStyles();
        let pill = document.getElementById('sigma-dirty-pill');
        if (!pill) {
            pill = document.createElement('div');
            pill.id = 'sigma-dirty-pill';
            document.body.appendChild(pill);
        }
        if (dirtyAreas.size === 0) {
            pill.style.display = 'none';
            pill.innerHTML = '';
            return;
        }
        const labels = Array.from(dirtyAreas.values()).join(' · ');
        pill.innerHTML = `<span style="color:#fbbf24;">●</span><span>미저장 변경사항: ${labels}</span>`;
        pill.style.display = 'inline-flex';
    }

    const dirty = {
        mark(area, label) {
            if (!area) return;
            dirtyAreas.set(String(area), label || String(area));
            renderDirtyPill();
        },
        clear(area) {
            if (!area) dirtyAreas.clear();
            else dirtyAreas.delete(String(area));
            renderDirtyPill();
        },
        isDirty() {
            return dirtyAreas.size > 0;
        },
        list() {
            return Array.from(dirtyAreas.keys());
        }
    };

    if (typeof root.addEventListener === 'function') {
        root.addEventListener('beforeunload', (e) => {
            if (dirty.isDirty()) {
                e.preventDefault();
                e.returnValue = '';
            }
        });
    }

    function openPasswordModal(promptText) {
        if (typeof document === 'undefined') return Promise.resolve(null);
        ensureStyles();
        return new Promise((resolve) => {
            const backdrop = document.createElement('div');
            backdrop.className = 'sigma-modal-backdrop';
            backdrop.innerHTML = `
                <div class="sigma-modal-box">
                    <div style="font-size:13.5px; font-weight:800; color:#38bdf8; margin-bottom:6px;">🔐 관리자 인증 (세션 내 자동 유지)</div>
                    <div style="font-size:12px; color:#cbd5e1; white-space:pre-line; line-height:1.45;">${String(promptText || '데이터베이스 저장을 위해 관리자 비밀번호를 입력하세요.').replace(/</g, '&lt;')}</div>
                    <input type="password" class="sigma-modal-input" id="sigma-modal-pw-input" placeholder="관리자 비밀번호 입력" autocomplete="current-password">
                    <div style="display:flex; justify-content:flex-end; gap:8px; margin-top:14px;">
                        <button type="button" id="sigma-modal-pw-cancel" style="padding:6px 14px; border-radius:5px; border:1px solid #475569; background:#1e293b; color:#cbd5e1; font-size:12px; cursor:pointer;">취소</button>
                        <button type="button" id="sigma-modal-pw-ok" style="padding:6px 16px; border-radius:5px; border:none; background:#0284c7; color:#fff; font-size:12px; font-weight:700; cursor:pointer;">인증 후 계속</button>
                    </div>
                </div>
            `;
            document.body.appendChild(backdrop);

            const input = backdrop.querySelector('#sigma-modal-pw-input');
            const okBtn = backdrop.querySelector('#sigma-modal-pw-ok');
            const cancelBtn = backdrop.querySelector('#sigma-modal-pw-cancel');
            const close = (val) => {
                if (backdrop.parentNode) backdrop.parentNode.removeChild(backdrop);
                resolve(val);
            };
            okBtn.onclick = () => close(input.value || '');
            cancelBtn.onclick = () => close(null);
            input.onkeydown = (ev) => {
                if (ev.key === 'Enter') close(input.value || '');
                if (ev.key === 'Escape') close(null);
            };
            setTimeout(() => input.focus(), 20);
        });
    }

    function clearAdminSession() {
        try {
            if (typeof sessionStorage !== 'undefined') sessionStorage.removeItem(SESSION_PW_KEY);
        } catch (e) {}
    }

    async function verifyAdminPassword(promptText, verifyUrl = '/api/sim/verify-password') {
        try {
            const cached = (typeof sessionStorage !== 'undefined') ? sessionStorage.getItem(SESSION_PW_KEY) : null;
            if (cached) {
                const vResp = await fetch(verifyUrl, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ password: cached })
                });
                const vData = await vResp.json().catch(() => ({}));
                if (vResp.ok && vData.valid) return cached;
                clearAdminSession();
            }
        } catch (e) {
            clearAdminSession();
        }

        const entered = await openPasswordModal(promptText);
        if (!entered) return null;

        try {
            const vResp = await fetch(verifyUrl, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ password: entered })
            });
            const vData = await vResp.json().catch(() => ({}));
            if (!vResp.ok || !vData.valid) {
                toast('비밀번호가 일치하지 않습니다: ' + (vData.error || '인증 실패'), 'error');
                return null;
            }
            if (typeof sessionStorage !== 'undefined') {
                sessionStorage.setItem(SESSION_PW_KEY, entered);
            }
            return entered;
        } catch (verr) {
            toast('비밀번호 검증 중 오류가 발생했습니다: ' + verr.message, 'error');
            return null;
        }
    }

    const api = {
        toast,
        dirty,
        verifyAdminPassword,
        clearAdminSession
    };

    root.SigmaUX = api;
    root.showToast = toast;
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = api;
    }
})(typeof window !== 'undefined' ? window : globalThis);
