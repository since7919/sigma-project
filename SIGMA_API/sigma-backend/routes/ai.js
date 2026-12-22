/**
 * SIGMA Backend - AI 리포트 / 그룹 분석 / 챗봇 라우터 (routes/ai.js)
 */
const express = require('express');

function createAiRouter() {
    const router = express.Router();

// ── AI 통계 분석 리포트 API (Groq Cloud 연동) ──
router.post('/api/ai/report', async (req, res) => {
    try {
        const { targetStats, baseStats, targetName, baseName } = req.body;
        
        const groqApiKey = process.env.GROQ_API_KEY;
        if (!groqApiKey) {
            return res.status(500).json({ error: 'GROQ_API_KEY가 설정되지 않았습니다.' });
        }

        const systemPrompt = `당신은 대한민국 경찰청 및 지자체 교통정보센터 소속의 '수석 신호운영 분석관'입니다.
이 리포트는 관할 지방경찰청장 및 최고 수준의 교통공학 전문가들에게 실제 결재 및 보고용으로 올라가는 공문서입니다.

[공문서 작성 지침 - 매우 중요]
1. 문체는 반드시 '~함', '~임', '~개소', '~초' 등의 건조하고 명확한 개조식(공문서체)을 사용할 것.
2. 주관적이거나 감정적인 수사("우려됩니다", "눈에 띕니다", "좋습니다", "안타깝게도")는 절대 금지.
3. [가장 중요] 절대로 수치의 원인을 자의적으로 추론하거나 데이터를 지어내지(Hallucination) 말 것! JSON 데이터의 키(예: totalJunctions는 총 교차로, yeondeungCount는 연등 교차로)를 정확히 매핑하고 섞지 마세요.
4. 연동 교차로(시스템 연동망)와 연등 교차로(자체 제어기가 없는 종속 교차로)는 엄격히 구분하여 수치를 혼동하지 마세요.
5. 오직 전달받은 [통계 데이터]의 팩트(수치, 증감률, 편차)만 건조하게 비교 및 나열하고, 통계적인 유의미한 차이(예: A대상이 B대상보다 X지표가 Y% 높음)만 명시할 것.
6. 불필요한 인사말이나 서론, 결론을 생략하고 즉시 [보고서 본문]만 출력할 것.
7. [필수 요건] 보고서 하단에 첨부하는 텍스트 막대그래프(ASCII 차트)는 반드시 '정확히 3개'만 생성할 것. (절대 2개나 5개를 생성하지 마세요)
8. [필수 요건] '4. 결론' 부분 작성 시, 당신의 외부 사전 학습 지식을 활용하여 해당 기준 대상(구청/지자체 또는 연동 그룹 간선도로 축)의 실제 교통 현황이나 도로망 특징을 서술하는 문장을 반드시 포함할 것. (예: "XX구는 서울 25개 자치구 중..." 또는 "XX그룹은 주요 간선도로 연동축으로서...") 그리고 문단 끝에 인용한 출처(예: "참조: 나무위키 'XX구/교통' 문서", "참조: 해당 지자체 신호운영 편람" 등)를 반드시 명기할 것.`;

        const userPrompt = `[비교 대상]
기준(Base): ${baseName}
비교(Target): ${targetName}

[통계 데이터]
- 기준: ${JSON.stringify(baseStats, null, 2)}
- 비교: ${JSON.stringify(targetStats, null, 2)}

위 데이터를 바탕으로 아래 목차(공문서 양식)에 따라 분석 리포트를 작성하십시오. (반드시 글(서술)이 먼저 나오고, 이를 뒷받침하는 표와 그래프가 뒤따르도록 작성)

1. 거시적 운영 특성 비교
   - 두 대상(구청/경찰서/연동그룹)의 전체 교차로 수, 연동 교차로 수, 연등 교차로 수(별개 지표임), 평균 신호주기, 연동화율 등 거시적 지표의 수치적 차이를 개조식으로 서술. (절대 원인을 추론하지 말 것)

2. 미시 및 연동망 구조 비교
   - 보호/비보호 좌회전 비율, 대각선 횡단보도, 감응신호 등 세부 운영 방식의 수치적 차이를 서술. (절대 원인을 추론하지 말 것)

3. 통계 요약표 및 핵심 지표 시각화 (근거 자료)
   - 연동 교차로(시스템 연동망 그룹핑)와 연등 교차로(자체 제어기가 없는 종속 교차로)는 완전히 다른 개념이므로 요약표에 반드시 분리해서 명확히 기재할 것.
   - 위 1, 2항의 서술을 뒷받침할 수 있도록 핵심 지표의 요약표(Markdown Table)를 제시하되, 반드시 세로로 긴 형태(행=지표)로 작성하세요. 열은 총 5개(1열: 지표명, 2열: 기준 수치, 3열: 비교 수치, 4열: 차이, 5열: 비율)로 구성하세요.
   - [필수] 1열의 지표명은 JSON 키(예: totalJunctions, avgCycle)를 그대로 노출하지 말고, 반드시 자연스러운 한국어(예: 총 교차로 수, 평균 주기 등)로 번역하여 작성하세요.
   - 차이 산식: [기준 수치] - [비교 수치] (예: 기준 100, 비교 1000 이면 차이는 -900)
   - 비율 산식: ([기준 수치] / [비교 수치]) * 100 (예: 기준 100, 비교 1000 이면 비율은 10%)
   - [중요] 외부 그래픽 라이브러리(Mermaid 등)를 사용하지 마세요. 대신 표(Table) 아래에 텍스트 기반의 직관적인 ASCII 아트 차트(막대그래프)를 가장 중요한 핵심 지표 3가지를 선정하여 정확히 3개 생성하세요.
   - 예시 (ASCII 차트):
\`\`\`text
[평균 신호주기 비교]
기준(${baseName}) : ██████████ (113.8초)
비교(${targetName}) : ████████████ (126.5초)
\`\`\`

4. 결론 및 특성 요약 (외부 지식 인용)
   - 위 통계 비교를 통해 확인된 두 대상의 시스템적 차이점을 요약하세요.
   - 추가로, 생성형 AI로서 당신이 학습한 사전 지식을 활용하여 해당 기준 대상(예: 지자체, 구청, 또는 주요 연동축/간선도로 등)의 교통, 도로망, 지리적 현황을 설명하는 문구를 1~2줄 자연스럽게 덧붙이세요.
   - 이때 반드시 출처를 명기해야 합니다. (예: "참조: 나무위키 'XX/교통' 문서", "참조: 해당 지자체/경찰청 교통운영 편람" 등)`;

        let response;
        let retries = 3;
        let delay = 3000;
        let reportText = "";

        while (retries > 0) {
            try {
                response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
                    method: 'POST',
                    headers: {
                        'Authorization': `Bearer ${groqApiKey}`,
                        'Content-Type': 'application/json'
                    },
                    body: JSON.stringify({
                        model: 'openai/gpt-oss-120b',
                        messages: [
                            { role: 'system', content: systemPrompt },
                            { role: 'user', content: userPrompt }
                        ],
                        temperature: 0.7
                    })
                });

                const data = await response.json();
                
                if (response.ok && data.choices && data.choices.length > 0) {
                    reportText = data.choices[0].message.content;
                    break;
                                } else {
                    let errMsg = 'AI 응답 실패';
                    if (data.error) errMsg = typeof data.error === 'string' ? data.error : (data.error.message || JSON.stringify(data.error));
                    if (errMsg.toLowerCase().includes('rate limit')) {
                        throw { status: 429, message: errMsg };
                    }
                    throw new Error(errMsg);
                }
            } catch (err) {
                if (err.status === 429 || String(err.message).toLowerCase().includes('rate')) {
                    retries--;
                    if (retries === 0) throw err;
                    await new Promise(resolve => setTimeout(resolve, delay));
                    delay += 2000;
                } else {
                    throw err;
                }
            }
        }

        res.json({ report: reportText });

    } catch (error) {
        console.error('AI Report Error:', error.message);
        if (error.status === 429 || String(error.message).toLowerCase().includes('rate')) {
            return res.status(503).json({ error: '⏳ Groq API 분당 한도를 초과했습니다.\n잠시 후 다시 시도해 주세요.' });
        }
        res.status(500).json({ error: error.message });
    }
});

// ── AI 단일 그룹 연동분석 리포트 API (Groq Cloud 연동 - 일계획 1~3 전 시간대 딥리서치 규격) ──
router.post('/api/ai/group-report', async (req, res) => {
    try {
        const { 
            groupId, 
            groupName, 
            regionName, 
            totalDistanceM, 
            junctionCount, 
            planScope,
            weekdayPeakAnalysis,
            weekendPattern,
            criticalOffsets,
            todMismatchCount,
            cycle, 
            bandUp, 
            bandDown, 
            bandEfficiency, 
            membersSummary, 
            todSummary,
            offsetSummary,
            cycleFlowSummary
        } = req.body;
        
        const groqApiKey = process.env.GROQ_API_KEY;
        if (!groqApiKey) {
            return res.status(500).json({ error: 'GROQ_API_KEY가 설정되지 않았습니다.' });
        }

        const systemPrompt = `당신은 대한민국 경찰청 및 도로교통공단 교통신호운영분석센터의 '수석 신호운영 분석관'입니다.
본 리포트는 관할 지방경찰청장 및 교통공학 전문가들에게 실제 보고 및 신호개선 결재용으로 상정되는 공식 행정·기술 공문서입니다.
본 보고서는 특정 1개 시간대만이 아니라, '일계획 1(평일 24시간: 출근/낮/퇴근)'과 '일계획 2·3(주말 토·일)' 전 시간대를 망라하는 종합 딥리서치 보고서입니다.

[공문서 작성 지침 - 엄격 준수]
1. 문체: 전형적인 공공기관 보고서 형식의 개조식('~함', '~임', '~개소', '~초', '~m', '~%')을 철저히 준수할 것.
2. 어조: 감정적이거나 모호한 표현을 배제하고, 수치와 교통공학 이론(차량진행파, 대역폭, 충격파, 대기행렬 역류 등)에 근거하여 객관적으로 서술할 것.
3. 팩트 준수: 제시된 거리, 주기, 옵셋, 밴드폭 데이터에 근거하여 작성하되, 수치를 임의로 왜곡하지 말 것.
4. 아래 4개 항목 목차에 따라 전문적이고 실무적인 '6. 수석 신호운영분석관 종합 진단 소견 및 개선 권고'를 작성할 것:
   - 가. 일계획 1~3(평일/주말) 24시간 TOD 신호주기 적정성 및 전이(Transition) 진단 (심야/주간/출퇴근 주기 체계 및 주기 급변 구간 검토)
   - 나. 시공도(TSD) 전 시간대 연동 대역폭 및 진행파(Green Wave) 품질 평가 (시간대별 상·하향 대역 효율 및 연속류 주행성)
   - 다. 교차로 간 옵셋(Offset) 편차 및 대기행렬(Queue) 관리 분석 (주행시간 대비 옵셋 불일치 교차로, 병목구간 유입조절 및 유턴/좌회전 공간 확보)
   - 라. 수석 신호운영분석관 실무 개선 권고사항 (Action Plan) (시간대별 주기 조정안, 옵셋 미세조정안, 전적색/보행안전 및 감응제어 도입)`;

        const userPrompt = `[연동 그룹 딥리서치 공학 제원]
- 연동 그룹: 그룹 ${groupId} (${groupName || '간선 연동축'})
- 관할 지자체: ${regionName || '서울특별시'}
- 소속 교차로 수: ${junctionCount}개소
- 연동축 총 연장: ${totalDistanceM} m (${(totalDistanceM / 1000).toFixed(2)} km)
- 분석 범위: ${planScope || '일계획 1(평일), 일계획 2(토요일), 일계획 3(일요일) 24시간 전수 분석'}
- 평일 3대 시간대 시공도 실측치: ${JSON.stringify(weekdayPeakAnalysis || { cycle, bandUp, bandDown, bandEfficiency })}
- 주말(토·일) 통행 및 주기 패턴: ${weekendPattern || '주말 낮시간대 150~160초 집중, 심야 100초 단축'}
- 옵셋 편차 주의 교차로: ${JSON.stringify(criticalOffsets || [])}
- 일계획 불일치 교차로 수: ${todMismatchCount || 0}개소

위 실측 공학 다이제스트 데이터를 기반으로, 실제 도로교통공단/경찰청 신호운영 개선 결과보고서 규격의 '6. 수석 신호운영분석관 종합 진단 소견 및 개선 권고' 섹션을 작성하십시오.`;

        let response;
        let retries = 3;
        let delay = 3000;
        let reportText = "";

        while (retries > 0) {
            try {
                response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
                    method: 'POST',
                    headers: {
                        'Authorization': `Bearer ${groqApiKey}`,
                        'Content-Type': 'application/json'
                    },
                    body: JSON.stringify({
                        model: 'openai/gpt-oss-120b',
                        messages: [
                            { role: 'system', content: systemPrompt },
                            { role: 'user', content: userPrompt }
                        ],
                        temperature: 0.6
                    })
                });

                const data = await response.json();
                if (response.ok && data.choices && data.choices.length > 0) {
                    reportText = data.choices[0].message.content;
                    break;
                } else {
                    let errMsg = 'AI 응답 실패';
                    if (data.error) errMsg = typeof data.error === 'string' ? data.error : (data.error.message || JSON.stringify(data.error));
                    if (errMsg.toLowerCase().includes('rate limit')) {
                        throw { status: 429, message: errMsg };
                    }
                    throw new Error(errMsg);
                }
            } catch (err) {
                if (err.status === 429 || String(err.message).toLowerCase().includes('rate')) {
                    retries--;
                    if (retries === 0) throw err;
                    await new Promise(resolve => setTimeout(resolve, delay));
                    delay += 2000;
                } else {
                    throw err;
                }
            }
        }

        res.json({ report: reportText });

    } catch (error) {
        console.error('AI Group Report Error:', error.message);
        if (error.status === 429 || String(error.message).toLowerCase().includes('rate')) {
            return res.status(503).json({ error: '⏳ Groq API 분당 한도를 초과했습니다.\n잠시 후 다시 시도해 주세요.' });
        }
        res.status(500).json({ error: error.message });
    }
});

// ==========================================
// 🤖 2. AI 챗봇 (RAG 기반 경량 질의응답) 라우터
// ==========================================
router.post('/api/ai/chat', async (req, res) => {
    try {
        const { message, contextData } = req.body;
        
        const groqApiKey = process.env.GROQ_API_KEY;
        
        if (!groqApiKey) {
            return res.status(500).json({ error: 'GROQ_API_KEY가 설정되지 않았습니다.' });
        }

        const systemPrompt = `당신은 'SIGMA AI Copilot'이라는 이름의 신호운영 전문 어시스턴트입니다.
사용자는 교통공학 전문가 및 경찰입니다.
사용자의 질문과 함께, 시스템이 사전에 검색해 둔 [참고 데이터(JSON)]가 제공됩니다.
당신은 이 참고 데이터를 바탕으로 사용자의 질문에 친절하고 명확하게 답변해야 합니다.\n특히 특정 시간대의 신호주기, 연동(Offset), 또는 신호배분(시간)을 묻는 질문이라면, 제공된 tod_plans(시간대별 운영계획)를 분석하여 해당 시간에 적용되는 정확한 주기, 연동값, 신호시간을 바탕으로 답변하세요.
데이터에 없는 내용을 지어내지 마시고, 데이터로 답변할 수 없는 질문은 "제공된 데이터만으로는 알 수 없습니다"라고 정중히 답하십시오.
답변은 너무 길지 않게 요점만 3~4문장 내외로 간결하게 마크다운으로 작성하세요.`;

        const userPrompt = `[사용자 질문]
${message}

[시스템이 검색한 참고 데이터]
${JSON.stringify(contextData, null, 2)}`;

        const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${groqApiKey}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                model: 'openai/gpt-oss-120b',
                messages: [
                    { role: 'system', content: systemPrompt },
                    { role: 'user', content: userPrompt }
                ],
                temperature: 0.6
            })
        });

        const data = await response.json();
        
        if (response.ok && data.choices && data.choices.length > 0) {
            res.json({ reply: data.choices[0].message.content });
        } else {
            console.error('Groq Error:', data);
            let errMsg = 'AI 응답 처리에 실패했습니다.';
            if (data.error) errMsg = typeof data.error === 'string' ? data.error : (data.error.message || JSON.stringify(data.error));
            res.status(500).json({ error: errMsg });
        }
    } catch (error) {
        console.error('AI Chat Error:', error.message);
        res.status(500).json({ error: error.message });
    }
});

    return router;
}

module.exports = { createAiRouter };
