/**
 * 현장 목록 (읽기 전용 편의 모듈)
 *
 * ⚠️ 이 파일은 **어디에서도 import 하지 않습니다** (죽은 코드였습니다).
 *    예전에는 기본 현장 10곳을 여기에 따로 적 어 두었는데,
 *    실제 운영 목록(활성 13 + 준공 3 = 16)과 어긋나 오해를 만들었습니다.
 *
 * 그래서 목록을 중복 정의하지 않고 저장소의 단일 출처를 그대로 씁니다.
 * (src/utils/storage.ts 의 DEFAULT_SITES / DEFAULT_COMPLETED_SITES)
 */

import { Site } from '../types';
import { getCompletedSites, getSites } from '../utils/storage';

export const sites: Site[] = [...getSites(), ...getCompletedSites()];
