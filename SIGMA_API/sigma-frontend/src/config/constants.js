/**
 * SIGMA API Frontend - 공통 상수 단일 출처 (Single Source of Truth)
 */

const isLocalhost =
  typeof window !== 'undefined' &&
  (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1');

export const API_BASE =
  import.meta.env.VITE_API_BASE_URL || (isLocalhost ? 'http://localhost:4000' : '');

export const REGION_MAP = {
  'L01': '서울시', 'L02': '인천시', 'L03': '평택시', 'L04': '화성시',
  'L05': '동두천시', 'L06': '강릉시', 'L07': '원주시', 'L08': '용인시',
  'L09': '성남시', 'L10': '고양시', 'L11': '시흥시', 'L12': '천안시',
  'L13': '청주시', 'L14': '전주시', 'L15': '군산시', 'L16': '의왕시',
  'L17': '익산시', 'L18': '경주시', 'L19': '수원시', 'L20': '제주시',
  'L21': '서귀포시', 'L23': '부산시', 'L29': '대구시', 'L30': '대전시'
};
