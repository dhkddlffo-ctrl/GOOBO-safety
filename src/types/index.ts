// 현장 정보 타입
export interface Site {
  id: number;
  name: string;
  location: string;
  status: 'active' | 'inactive' | 'completed';
  completedAt?: string;
}

// 건의사항 타입
export interface Suggestion {
  id: string;
  siteId: number;
  siteName: string;
  workerName: string;
  phone: string;
  category: '안전' | '환경' | '작업조건' | '기타';
  title: string;
  content: string;
  images?: string[];
  status: '접수' | '검토중' | '완료' | '반려';
  createdAt: string;
  response?: string;
  respondedAt?: string;
  responseImages?: string[];
}

// 작업중지권 타입
export interface WorkStopRequest {
  id: string;
  siteId: number;
  siteName: string;
  workerName: string;
  phone: string;
  location: string;
  dangerType: '추락' | '낙하비래' | '전도' | '협착' | '전기' | '화재폭발' | '기타';
  description: string;
  images?: string[];
  status: '요청' | '승인' | '작업재개' | '반려';
  createdAt: string;
  approvedAt?: string;
  approvedBy?: string;
  resumedAt?: string;
  remarks?: string;
  resumeImages?: string[];
}

// 현장문서 타입
// 분류는 관리자가 직접 추가·수정·삭제할 수 있으므로 동적 문자열입니다.
// (기본 분류 목록은 src/data/documentCategories.ts 의 시드 참고)
export type DocumentCategory = string;

// 문서 분류의 소분류 (예: 교육일지 → 신규자교육 / 정기안전교육(근로자) …)
export type CategorySub = string;

// 문서 분류 정의
export interface CategoryMeta {
  key: string; // 분류명 (문서에 저장되는 값)
  icon: string; // 아이콘 (이모지)
  color: string; // 대표 색상
  desc: string; // 설명
  /** 소분류 목록 (없으면 undefined, 소분류를 모두 지우면 빈 배열) */
  subs?: CategorySub[];
  createdAt?: string;
}

export interface SiteDocument {
  id: string;
  siteId: number;
  siteName: string;
  title: string;
  category: DocumentCategory;
  /** 소분류 (해당 분류에 소분류가 없으면 undefined) */
  subcategory?: CategorySub;
  period?: string; // 해당 연월/기간 (예: 2026-11, 2026년 1분기)
  /** 첨부파일이 없는 게시글(글쓰기)은 '' 입니다 */
  fileName: string;
  fileSize: number; // bytes
  fileType: string; // MIME type
  version: string; // 예: v1.0
  uploadedBy: string;
  description?: string;
  storageKey: string; // IndexedDB 파일 키 (추후 R2 오브젝트 키로 교체 가능) — 파일이 없으면 ''
  /** 본문 글 (파일 없이 작성한 게시글) */
  body?: string;
  /** 공지 — 목록 최상단에 고정 */
  notice?: boolean;
  /** 중요 표시 */
  important?: boolean;
  /** 필독 — 현장 확인 필요 */
  requireAck?: boolean;
  createdAt: string;
}

// 현장 기본정보 타입
//
// ※ 삭제된 항목 (2026-11 개편)
//   - developerName(시행사)  : 시공사와 중복되어 삭제
//   - siteManager(현장소장) · siteOfficer(현장공무) · workerCount(현재 인원)
//   - officePhone(현장 사무실 연락처) · safetyManagerPhone(안전관리자 연락처)
//     → 현장소장 · 안전관리자 등 담당자 정보는 관리자(안전인력, staff)로 일원화했습니다.
//   - contractAmount(단일 계약금액) → contractAmounts(최초 · 변경1 · 변경2 …)
//   기존 저장 데이터는 siteInfoStorage 의 normalize 에서 자동으로 옮겨집니다.
export interface SiteInfo {
  siteId: number;
  siteName: string;
  /** 사업자 개시번호 (예: 123-45-67890) */
  businessNumber: string;
  address: string; // 소재지
  constructionType: string; // 공사분류 (예: 공동주택 신축)
  scale: string; // 규모 (예: 지하 3층 ~ 지상 25층, 3개동)
  contractPeriod: string; // 공사기간 (예: 2024-03 ~ 2027-02)
  startDate: string; // 착공일 (계약상)
  completionDate: string; // 준공일 (계약상)
  actualStartDate: string; // 실제착공일
  clientName: string; // 발주처
  contractorName: string; // 시공사
  siteAddress: string; // 현장주소
  /** 계약금액 목록 (최초 · 변경1 · 변경2 …) */
  contractAmounts: ContractAmount[];
  /** 계약서 사본 (파일 본문은 IndexedDB, 없으면 undefined) */
  contractFiles?: ContractAttachment[];
  staff: SiteStaff[]; // 관리자(안전인력) 목록
  notes: string; // 비고
  updatedAt: string;
}

/** 계약금액 1건 (최초 계약 · 변경 계약) */
export interface ContractAmount {
  id: string;
  /** 항목명 (예: 최초, 변경1, 변경2) */
  label: string;
  /** 금액 (예: 1,250억원) */
  amount: string;
}

/** 현장 계약서 1건 (파일 본문은 IndexedDB, 여기에는 정보만 저장) */
export interface ContractAttachment {
  id: string;
  fileName: string;
  fileSize: number; // bytes
  fileType: string; // MIME type 또는 확장자
  storageKey: string; // IndexedDB 파일 키
  uploadedAt: string; // ISO
  uploadedBy?: string;
}

/* ------------------------------------------------------------------ */
/* 관리자(안전인력)                                                     */
/* ------------------------------------------------------------------ */

export type StaffRole =
  '현장소장' | '안전보건관리책임자' | '안전관리자' | '관리감독자' | '안전담당자';

export const STAFF_ROLES: StaffRole[] = [
  '현장소장',
  '안전보건관리책임자',
  '안전관리자',
  '관리감독자',
  '안전담당자',
];

/**
 * 직무교육(2년 주기 재이수) 대상이 아닌 역할.
 *
 * 관리감독자 · 안전담당자는 직무교육이 아니라 **신규교육(8시간)** 이수 여부로 관리하고,
 * 선임일 대신 **지정일**을 기록합니다. 화면 입력란도 이 두 역할이 동일합니다.
 */
export const NEW_TRAINING_ROLES: StaffRole[] = ['관리감독자', '안전담당자'];

/** 해당 역할이 신규교육(8시간) 방식으로 관리되는지 (관리감독자 · 안전담당자) */
export const usesNewTraining = (role: StaffRole): boolean => NEW_TRAINING_ROLES.includes(role);

/** 관리자별 첨부자료 종류 */
export type StaffDocKind = '지정서' | '교육이수증';

export const STAFF_DOC_KINDS: StaffDocKind[] = ['지정서', '교육이수증'];

/**
 * 역할별로 필요한 첨부자료.
 *
 * - 안전보건관리책임자 : 안전보건관리책임자 지정서 · 교육이수증
 * - 안전관리자        : 안전관리자 지정서 · 교육이수증
 * - 관리감독자        : 관리감독자 지정서 · 신규교육이수증
 *   (관리감독자는 직무교육이 아니라 신규교육 8시간이므로 이름이 다릅니다)
 * - 안전담당자        : 안전담당자 지정서 · 신규교육이수증 (관리감독자와 동일)
 * - 현장소장          : 지정서 · 교육이수증
 */
export const STAFF_DOC_REQUIREMENTS: Record<StaffRole, StaffDocKind[]> = {
  현장소장: ['지정서', '교육이수증'],
  안전보건관리책임자: ['지정서', '교육이수증'],
  안전관리자: ['지정서', '교육이수증'],
  관리감독자: ['지정서', '교육이수증'],
  안전담당자: ['지정서', '교육이수증'],
};

/** 신규교육(8시간) 방식 역할의 '교육이수증'은 화면에서 '신규교육이수증'으로 표시합니다. */
export const staffDocLabel = (role: StaffRole, kind: StaffDocKind): string => {
  if (!STAFF_DOC_REQUIREMENTS[role].includes(kind)) return kind;
  if (usesNewTraining(role) && kind === '교육이수증') return '신규교육이수증';
  return kind;
};

/** 관리자별 첨부자료 1건 (파일 본문은 IndexedDB, 여기에는 정보만 저장) */
export interface StaffAttachment {
  id: string;
  kind: StaffDocKind; // 지정서 / 교육이수증
  fileName: string;
  fileSize: number; // bytes
  fileType: string; // MIME type 또는 확장자
  storageKey: string; // IndexedDB 파일 키
  uploadedAt: string; // ISO
  uploadedBy?: string;
}

export interface SiteStaff {
  id: string;
  role: StaffRole;
  name: string; // 성명
  phone?: string; // 연락처
  appointedAt?: string; // 선임일 (관리감독자는 지정일)
  dismissedAt?: string; // 해임일
  trainingDate?: string; // 직무교육 이수일
  newTraining8h?: boolean; // 관리감독자 신규교육(8시간) 이수 여부
  /** 지정서 · 교육이수증 등 첨부자료 (없으면 undefined) */
  attachments?: StaffAttachment[];
  note?: string; // 비고
}

// ---------------- 비상연락망 (게시판 부착용) ----------------

/** 현장 내부 비상연락망 구분 */
export type EmergencyGroup = '원청(현장)' | '본사' | '협력사';
export const EMERGENCY_GROUPS: EmergencyGroup[] = ['원청(현장)', '본사', '협력사'];

/** 현장 내부 비상연락망 1행 */
export interface EmergencyContact {
  id: string;
  group: EmergencyGroup; // 구분
  role: string; // 직책 / 담당업무
  name: string; // 성명
  phone: string; // 연락처 (휴대전화)
  duty: string; // 비상시 주요 임무
}

/** 외부 유관기관 1행 */
export interface ExternalAgency {
  id: string;
  category: string; // 구분 (긴급구조 / 치안·교통 / 노동·안전 …)
  name: string; // 기관명
  phone: string; // 전화번호
  note: string; // 관할 / 비고
  /** 주소 기반 자동 입력 여부 */
  autoFilled?: boolean;
  /** 담당자가 번호를 확인했는지 */
  verified?: boolean;
}

/** 지정병원 1행 */
export interface DesignatedHospital {
  id: string;
  category: string; // 구분 (중증·야간 / 경상·주간)
  name: string; // 병원명
  erPhone: string; // 응급실 직통번호
  address: string; // 도로명 주소
  distance: string; // 거리 / 소요시간
  /** 주소 기반 자동 입력 여부 */
  autoFilled?: boolean;
  /** 담당자가 직통번호를 확인했는지 */
  verified?: boolean;
}

/** 현장별 비상연락망 게시판 */
export interface EmergencyPlan {
  siteId: number;
  siteName: string;
  constructionName: string; // 공사명
  siteAddress: string; // 현장 주소 (도로명 + 출입구 위치)
  author: string; // 작성자 (예: 안전관리자 홍길동)
  entryPoint: string; // 유도자 배치 출입구 (예: 현장 정문)
  /** 지정병원 약도 이미지 (IndexedDB 키) */
  mapImageKey?: string;
  contacts: EmergencyContact[];
  agencies: ExternalAgency[];
  hospitals: DesignatedHospital[];
  updatedAt: string;
}

/* ------------------------------------------------------------------ */
/* 안전 조직도 (현장별)                                                  */
/* ------------------------------------------------------------------ */

/**
 * 조직도 구성원 1인.
 * `position` 은 직급·구분(대표/부사장/소장/차장/공사…)이고,
 * 소속 부서·직책은 상위 `OrgUnit.title` 에 들어갑니다.
 */
export interface OrgMember {
  id: string;
  position: string; // 직급·구분 (예: 대표, 부사장, 소장, 차장, 공사)
  name: string; // 성명
  phone: string; // 연락처
  duties: string[]; // 담당업무 항목
}

/** 조직도 1개 상자 (부서·직책 단위) */
export interface OrgUnit {
  id: string;
  title: string; // 직책·부서 (예: 대표이사, 본사 안전팀, 관리감독자)
  /** 단(段) 안에서의 가로 칸 위치 (0부터). 미지정 시 배열 순서를 사용합니다. */
  col?: number;
  /** true 이면 항상 단의 가운데 칸에 고정됩니다 (이동 불가). */
  pinCenter?: boolean;
  members: OrgMember[];
}

/** 조직도 세로 단(段) — 위에서 아래로 이어지는 한 줄 */
export interface OrgTier {
  id: string;
  /** 가로 정렬: 가운데 / 양끝 / 오른쪽 (구버전 호환용, 현재는 col 로 위치 지정) */
  align: 'center' | 'between' | 'end';
  /** 단의 가로 칸 수. 미지정 시 상자 개수로 계산합니다. */
  cols?: number;
  units: OrgUnit[];
}

/** 현장별 안전 조직도 + 업무분장 */
export interface SiteOrgChart {
  siteId: number;
  siteName: string;
  constructionName: string; // 공사명
  author: string; // 작성자
  tiers: OrgTier[];
  note: string; // 비고 (개정 이력 등)
  updatedAt: string;
  /** 기본 서식 버전. 구버전 데이터는 읽을 때 새 구조로 자동 이전됩니다. */
  layoutVersion?: number;
}

// 피해자 결혼여부
export type MaritalStatus = '미혼' | '기혼' | '기타';

// 피해자 국적 구분
export type NationalityType = '내국인' | '외국인';

// 사고 처리결과 (산재(원청) = 원청사 산재 처리)
export type TreatmentResult = '공상' | '산재' | '산재(원청)' | '질병성' | '미처리';

// 사업(산업)재해조사표 제출 여부
export type DisasterReportStatus = '제출' | '미제출' | '제출대상 아님';

// 첨부서류 체크란
export type AttachmentCheckKey = 'laborContract' | 'medicalOpinion';

/**
 * 사고사례 작성 유형
 *
 *  - '사고' : 업무상 사고 — 기존 회사 서식(사고원인 및 대책 보고서 등)으로 작성합니다.
 *  - '질병' : 업무상 질병 — 근로복지공단 「보험가입자 의견서」(별지 제4호의2) 서식으로 작성합니다.
 *
 * 예전에 저장한 사고사례에는 이 값이 없으므로 **없으면 '사고'** 로 봅니다.
 */
export type AccidentCaseKind = '사고' | '질병';

/** 별지 자유서술 항목 (번호 · 제목 · 내용) */
export interface DiseaseOpinionClause {
  id: string;
  /** 소제목 (예: 당 현장에서의 실근로 기간 부족) */
  title: string;
  /** 서술 내용 */
  body: string;
}

/** 별첨 서류 (서류명 + 매수) */
export interface DiseaseOpinionAppendix {
  id: string;
  /** 서류명 (예: 근로계약서) */
  name: string;
  /** 매수 (예: 8매) */
  copies: string;
}

/**
 * 보험가입자 의견서 (근로복지공단 별지 제4호의2 서식)
 *
 * 업무상 질병을 주장하는 요양급여 신청에 대하여 **사업주(보험가입자)의 의견**을
 * 서식 그대로 기록합니다. 1장은 서식 항목, 2장(별지)은 자유 서술입니다.
 */
export interface DiseaseOpinion {
  /* ---------- 표제 ---------- */
  /** 재해자(신청인) 성명 */
  workerName: string;
  /** 주민등록번호 */
  workerResidentId: string;
  /** 재해 발생일 (= 발병일) */
  onsetDate: string;
  /** 상병명 (예: 요추 2-3번 추간판장애) */
  diseaseName: string;

  /* ---------- 1. 신청인과 관련하여 아래사항을 구체적으로 기재 ---------- */
  /** 채용일자 */
  hireDate: string;
  /** 국적 */
  nationality: string;
  /** 직종 */
  jobType: string;
  /** 출근시간 (HH:mm) */
  workStartTime: string;
  /** 퇴근시간 (HH:mm) */
  workEndTime: string;
  /** 작업개시시간 (HH:mm) */
  taskStartTime: string;
  /** 종사상 지위 */
  employmentStatus: '' | '상용' | '임시' | '일용';
  /** 고용형태 */
  employmentType: '' | '정규직' | '비정규직';
  /** 보험가입자(사업주)와의 관계 — 사업주 여부 */
  ownerStatus: '' | '해당없음' | '실제사업주(동업자포함)' | '하수급사업주';
  /** 보험가입자(사업주)와의 관계 — 친인척 여부 */
  relativeStatus: '' | '해당 없음' | '배우자' | '부모' | '자녀' | '형제자매' | '기타 친인척';
  /** 친인척 '기타' 선택 시 관계 */
  relativeEtc: string;
  /** 근로자 유형 (복수 선택) */
  workerTypes: string[];
  /** 근로자 유형 — 특수형태근로종사자 등 기타 기재 */
  workerTypeEtc: string;
  /** 담당업무 */
  dutyDescription: string;
  /** 임금 (월급 · 일급 · 시간급 등) */
  wage: string;
  /** 재해발생 이후 근무이력 */
  workHistoryAfter: string;

  /* ---------- 2. 재해사실 또는 발병사실에 대한 의견 ---------- */
  /** 귀사는 신청인의 재해사실을 인정합니까? */
  acknowledge: '' | '예' | '아니오' | '기타';
  /** '기타' 선택 시 관련내용 */
  acknowledgeEtc: string;
  /** 재해사실을 인정하지 않는 경우 그 사유 */
  rejectReason: string;

  /* ---------- 3. 업무상 질병판정위원회 심의대상 안내 ---------- */
  /** 통지받을 사업주(또는 사업장 담당자) 성명 */
  noticeName: string;
  /** 통지받을 휴대폰번호 */
  noticePhone: string;
  /** 개인정보 이용 동의 */
  noticeAgreed: boolean;

  /* ---------- 확인 및 사업장 정보 ---------- */
  /** 작성일 */
  writtenDate: string;
  /** 사업장명 */
  workplaceName: string;
  /** 소재지 */
  workplaceAddress: string;
  /** 사업주 */
  ownerName: string;
  /** 전화번호 */
  phoneNumber: string;
  /** 휴대폰 */
  mobileNumber: string;
  /** E-Mail */
  email: string;
  /** 수신 (예: 근로복지공단 00000 귀하) */
  recipient: string;

  /* ---------- 별지 (2/2) ---------- */
  /** 도입 문단 */
  attachmentIntro: string;
  /** 번호 항목 (1. ~ n.) */
  attachmentClauses: DiseaseOpinionClause[];
  /** 별첨 서류 목록 */
  appendixes: DiseaseOpinionAppendix[];
}

/** 사고사례 첨부파일 (파일 본문은 IndexedDB, 목록에는 메타데이터만) */
export interface AccidentAttachment {
  id: string;
  /** 원본 파일명 */
  name: string;
  /** 파일 크기 (bytes) */
  size: number;
  /** MIME 타입 */
  type: string;
  /** IndexedDB 저장 키 (documentStorage.putFile) */
  storageKey: string;
  /** 첨부서류 구분 (체크란과 연결) */
  kind?: '근로계약서' | '진단서 및 의사소견서' | '기타';
  uploadedAt: string;
}

// 서명란 (회사 서식 FWP-006 · 사고원인 및 대책 보고서)
export interface AccidentSigner {
  id: string;
  /** 직책 (예: 안전관리자, 본사 안전팀장) */
  role: string;
  /** 성명 (인쇄 후 수기 서명) */
  name?: string;
}

// 목격자 진술서 (회사 서식 FWP-006-3.01)
export interface WitnessStatement {
  id: string;
  /** 목격자 성명 */
  name: string;
  /** 목격자 연락처 */
  phone?: string;
  /** 목격자 직종 */
  jobType?: string;
  /** 피해자와의 관계 (동료, 반장 등) */
  relation?: string;
  /** 진술 내용 */
  statement: string;
  /** 진술 작성일 (yyyy-mm-dd) */
  statementDate?: string;
  /** '사실과 같음' 확인 여부 */
  confirmed?: boolean;
  /* ---- 서식 FWP-006-3.01 본인사항 ---- */
  /** 본적 */
  permanentAddress?: string;
  /** 주소 */
  address?: string;
  /** 주민등록번호 */
  residentId?: string;
  /** 소속 (예: 구보공영) */
  affiliation?: string;
  /* ---- 서식 FWP-006-3.01 작업사항 ---- */
  /** 사고자가 하던 일 */
  victimTask?: string;
  /** 목격자가 하던 일 */
  witnessTask?: string;
  /** 같이 일하던 사람 */
  coworker?: string;
}

/* ------------------------------------------------------------------ */
/* 경향분석 · 경영자검토용 분류 (1단계 데이터 모델)                      */
/* ------------------------------------------------------------------ */

/**
 * 원인 분류 — 경향분석(반복되는 원인 파악)을 위한 표준 분류입니다.
 * 4M1E(인적·물적·환경적·관리적) 기준이며, 서술형 `cause` 와 별도로 기록합니다.
 * 기존 자료에는 값이 없으므로 **없으면 '미분류'** 로 봅니다.
 */
export type CauseCategory = '인적' | '물적' | '환경적' | '관리적' | '미분류';

/** 피해자 소속 구분 — 직영(구보공영) / 협력사(하수급) / 기타 */
export type VictimEmployerType = '직영' | '협력사' | '기타';

/**
 * 경영자 검토 상태.
 * '미검토' = 아직 검토 전(기존 자료의 기본값).
 */
export type ReviewStatus = '미검토' | '검토중' | '승인' | '조건부 승인' | '반려';

// 사고사례 타입
export interface AccidentCase {
  id: string;
  siteId: number;
  siteName: string;
  /**
   * 작성 유형 — '사고'(업무상 사고) / '질병'(업무상 질병).
   * 예전 자료에는 없으므로 **없으면 '사고'** 로 봅니다.
   */
  kind?: AccidentCaseKind;
  /** 업무상 질병 사례일 때 보험가입자 의견서(별지 제4호의2) 내용 */
  diseaseOpinion?: DiseaseOpinion;
  accidentDate: string; // 사고 발생 일시
  accidentType:
    | '추락'
    | '낙하비래'
    | '전도'
    | '협착'
    | '전기감전'
    | '화재폭발'
    | '끼임'
    | '부딪힘'
    | '넘어짐'
    | '질병'
    | '기타';
  severity: '경상' | '중상' | '사망' | '무재해' | '질병';
  location: string; // 사고 발생 장소
  victimName?: string; // 피해자 성명 (선택)
  victimAge?: number; // 피해자 나이
  victimHireDate?: string; // 피해자 입사일 (yyyy-mm-dd, 선택)
  /* ---- 피해자 상세 정보 ---- */
  victimJobType?: string; // 직종
  victimBirthDate?: string; // 생년월일 (yyyy-mm-dd)
  victimRank?: string; // 직급 (예: 배관공, 반장)
  victimMaritalStatus?: MaritalStatus; // 결혼여부
  victimFamily?: string; // 가족관계
  victimPhone?: string; // 연락처
  victimNationality?: NationalityType; // 국적 구분 (내국인/외국인)
  /* ---- 사고원인 및 대책 보고서 (서식 FWP-006) ---- */
  actionTaken?: string; // 조치 사항
  relatedNotes?: string; // 관련원부 — 안전관리팀장 현장방문 확인내용
  relatedEtc?: string; // 관련원부 — 기타
  safetyManagerName?: string; // 안전관리자
  siteManagerName?: string; // 안전보건관리책임자 (구 '현장소장대리인')
  hqSafetyTeamLeaderName?: string; // 본사 안전팀장 (서명란)
  hqSafetyExecutiveName?: string; // 본사 안전임원 (서명란)
  /** 서명란 (직책·성명 목록 · 추가/삭제 자유) — 없으면 위 4개 필드에서 자동 생성 */
  signers?: AccidentSigner[];
  /* ---- 재해(사고) 상황 ---- */
  disasterDate?: string; // 재해 발생일 (yyyy-mm-dd)
  disasterPlace?: string; // 재해 발생 장소
  situationDiagram?: string; // 재해 상황도 (PNG data URL)
  situationNote?: string; // 상황도 설명
  witnesses?: WitnessStatement[]; // 목격자 진술서
  description: string; // 사고 경위
  cause: string; // 사고 원인 (서술)
  /** 원인 분류 (4M1E) — 경향분석용. 없으면 '미분류' */
  causeCategory?: CauseCategory;
  preventiveMeasures: string; // 재발 방지 대책
  images?: string[]; // 사고 현장 사진
  status: '접수' | '조사중' | '완료';

  /* ---- 경향분석 · 재해율 지표 ---- */
  /** 피해자 소속 (직영 / 협력사 / 기타) — 소속별 집계용 */
  victimEmployer?: VictimEmployerType;
  /** 협력사명 (victimEmployer === '협력사' 일 때) */
  victimCompanyName?: string;
  /** 휴업일수 (재해로 인한 근로손실일수) */
  lostDays?: number;
  /** 입원일수 */
  hospitalDays?: number;

  /* ---- 경영자 검토 ---- */
  /** 검토 상태 — 없으면 '미검토' */
  reviewStatus?: ReviewStatus;
  /** 검토일 (yyyy-mm-dd) */
  reviewedAt?: string;
  /** 검토자 (직책·성명) */
  reviewedBy?: string;
  /** 검토 의견 */
  reviewComment?: string;

  /* ---- 재발방지 대책 이행 추적 ---- */
  /** 대책 이행 담당자 */
  actionOwner?: string;
  /** 대책 완료 기한 (yyyy-mm-dd) */
  actionDueDate?: string;
  /** 대책 완료일 (yyyy-mm-dd) */
  actionDoneDate?: string;
  /** 이행 확인자 */
  actionConfirmedBy?: string;
  createdAt: string;
  reporterName: string; // 보고자
  reporterPhone: string;
  completedAt?: string;
  investigationResult?: string; // 조사 결과
  investigationImages?: string[];
  // 새로 추가되는 필드
  disasterReportSubmitted?: DisasterReportStatus; // 사업(산업)재해조사표 제출 여부
  treatmentResult?: TreatmentResult; // 사고 처리결과
  /** 산재(원청) 선택 시 원청사명 */
  primeContractor?: string;
  /* ---- 첨부서류 및 체크란 ---- */
  /** 근로계약서 확보 여부 */
  docLaborContract?: boolean;
  /** 진단서 및 의사소견서 확보 여부 */
  docMedicalOpinion?: boolean;
  /** 첨부파일 목록 */
  attachments?: AccidentAttachment[];
  /** 임시저장본 여부 (게시판에는 올리지 않음) */
  isDraft?: boolean;
  /** 마지막 임시저장 시각 */
  draftUpdatedAt?: string;
}

/* ------------------------------------------------------------------ */
/* 위험성평가 (서식 SCM-002-1.01 위험성평가표 / 등록부)                  */
/* ------------------------------------------------------------------ */

/**
 * 강도 · 빈도 점수. 양식 기준으로 1(하) 또는 2(상)만 사용합니다.
 * (등급표: 가) 강도/빈도 1(하) 2(상))
 */
export type RiskScore = 1 | 2;

/**
 * 평가 등급.
 * ⚠️ 양식의 '평가합계'는 강도 × 빈도 가 아니라 **강도 + 빈도** 입니다.
 *    합계 2~3 → 하(일상관리), 합계 4 → 상(중점관리)
 */
export type RiskGrade = '하' | '상';

/** 위험요인 1행 */
export interface RiskRow {
  id: string;
  workPeriod: string; // 작업 기간
  workLocation: string; // 작업 위치
  hazardFinder: string; // 위험요인 도출자
  hazard: string; // 위험요인(Hazard) — 근본적인 원인 도출
  accidentType: string; // 재해 형태 (까임, 끼임, 추락 …)
  intensity: RiskScore | 0; // 강도 (0 = 미선택)
  frequency: RiskScore | 0; // 빈도 (0 = 미선택)
  manageRegistered: 'O' | 'X' | ''; // 관리 등록 여부
  improvementPlan: string; // 개선조치계획
  actionDueDate: string; // 조치예정일 (yyyy-mm-dd)
  actionDoneDate: string; // 조치완료일 (yyyy-mm-dd)
  inspector: string; // 점검 담당자
  /**
   * 이 행에서 사용자가 직접 고친 조치/점검 항목 목록.
   * 여기에 들어 있는 항목은 '아래 행에 함께 적용'에서 제외됩니다.
   * (위에서 값을 내려받기만 한 행은 기록되지 않으므로 계속 따라갑니다)
   */
  actionEdited?: ('actionDueDate' | 'actionDoneDate' | 'inspector')[];
}

/** 위험성평가표 / 등록부 1건 */
export interface RiskAssessment {
  id: string;
  siteId: number;
  siteName: string;
  constructionName: string; // 공사명 (표 상단)
  author: string; // 작성자(팀장/반장)
  writtenAt: string; // 작성일 (yyyy-mm-dd)
  rows: RiskRow[]; // 기본 5행 (1장) — 화면에서 행 추가·삭제 가능, 5행 초과 시 2장부터 6행씩
  extraHazards: string; // 추가위험요인 (필요시/소장)
  monitoringNote: string; // 모니터링 실천통보 (조치내용/요약, 결과)
  note: string; // 비고
  /**
   * 조치/점검 값을 아래 행에 함께 적용할지 여부.
   * 한 행에서 점검일·점검자를 지정하면 그 아래 행들도 같은 값으로 채워집니다.
   * (개별 행은 이후에 따로 수정할 수 있습니다)
   * 저장된 예전 자료에는 이 값이 없으므로 undefined = 적용(켜짐) 으로 봅니다.
   */
  actionCascade?: boolean;
  /**
   * 아직 게시판에 올리지 않은 **임시저장(작성 중)** 글인지.
   *
   *  - true  : [✍️ 위험성평가 작성]으로 새로 연 작업 사본입니다.
   *            게시판 목록·이전 작성글 불러오기·상등급 불러오기에는 나타나지 않습니다.
   *            [📝 게시글 등록]을 누르면 이 값이 지워지며 게시판에 올라갑니다.
   *  - 없음  : 게시판에 등록된 글입니다.
   *            (예전에 저장한 자료에는 이 값이 없으므로 그대로 등록된 글로 봅니다)
   */
  isDraft?: boolean;
  createdAt: string;
  updatedAt: string;
}

/**
 * 위험성평가 부속 서식 첨부 (양식 10~13페이지 등)
 *
 * 10~13페이지(일일 재해 有/無 확인현황)는 인원별 일일 대장이라
 * 화면에서 직접 입력받지 않고, 작성한 파일을 그대로 올려 보관합니다.
 * 파일 본문은 IndexedDB(documentStorage)에, 정보는 LocalStorage에 저장합니다.
 */
export interface RiskAttachment {
  id: string;
  siteId: number;
  siteName: string;
  title: string; // 문서명 (예: 2026년 11월 일일 재해 유무 확인현황)
  period: string; // 해당 연월 (예: 2026-11)
  fileName: string;
  fileSize: number; // bytes
  fileType: string; // MIME type
  storageKey: string; // IndexedDB 파일 키
  uploadedBy: string;
  createdAt: string;
}

/**
 * 위험성평가 올리기 — 이미지로 올린 위험성평가 1건
 *
 * 현장에서 화면에 직접 입력하기 어려울 때, 종이에 작성한 위험성평가표를
 * 사진으로 찍어 여러 장 올려 한 건으로 보관합니다.
 * 페이지(이미지) 본문은 IndexedDB, 정보는 LocalStorage 에 저장합니다.
 */
export interface RiskUploadPage {
  id: string;
  fileName: string;
  fileSize: number; // bytes
  fileType: string; // MIME type
  storageKey: string; // IndexedDB 파일 키
}

export interface RiskUpload {
  id: string;
  siteId: number;
  siteName: string;
  title: string; // 제목 (예: 2026년 11월 수시 위험성평가)
  writtenAt: string; // 작성일 (yyyy-mm-dd)
  author: string; // 작성자
  note: string; // 비고
  pages: RiskUploadPage[]; // 올린 이미지 (순서대로)
  uploadedBy: string;
  createdAt: string;
  updatedAt: string;
}

/**
 * 위험성평가 게시글에 달린 댓글 1건
 *
 * 등록부(서식으로 작성한 글)와 이미지로 올린 글 모두에 달 수 있습니다.
 * `targetType` 으로 어느 게시판 글에 달린 댓글인지 구분합니다.
 */
export interface RiskComment {
  id: string;
  /** 어느 게시판 글에 달린 댓글인지 */
  targetType: 'assessment' | 'upload';
  /** 등록부 id 또는 올린 자료 id */
  targetId: string;
  siteId: number;
  /** 댓글 작성자 이름 (관리자/작성자가 직접 적습니다) */
  author: string;
  body: string;
  createdAt: string;
}

/**
 * 상등급(중점관리) 위험요인 1행.
 *
 * 등록부(SCM-002-1.01)에서 평가등급이 '상'으로 나온 항목을 모아
 * 실제 개선조치의 이행 여부를 확인·관리하는 표입니다.
 * 양식 5페이지 구성: 작업기간 / 작업위치 / 위험요인 도출자 /
 *                   위험요인(Hazard) / 개선조치계획 / 실천·완료 / 확인자
 */
export interface HighGradeRow {
  id: string;
  workPeriod: string; // 작업 기간
  workLocation: string; // 작업 위치
  hazardFinder: string; // 위험요인 도출자
  hazard: string; // 위험요인(Hazard)
  improvementPlan: string; // 개선조치계획
  /** 실천/완료 — 조치 실행 내용과 완료 여부 */
  actionResult: string;
  /** 실천/완료 확인자 */
  confirmer: string;
}

/** 상등급 관리 시트 1건 (현장별 작성일 단위) */
export interface HighGradeRecord {
  id: string;
  siteId: number;
  siteName: string;
  writtenAt: string; // 작성일 (yyyy-mm-dd)
  rows: HighGradeRow[];
  note: string; // 비고
  createdAt: string;
  updatedAt: string;
}

/* ------------------------------------------------------------------ */
/* 위험성평가 보고서 묶음 — 등록부 1건에 딸린 부속 서식                   */
/* ------------------------------------------------------------------ */

/**
 * 회의록 결재란 (작성 / 검토 / 승인).
 * 양식 6페이지 상단 우측 결재 칸에 해당합니다.
 */
export interface ApprovalLine {
  writer: string; // 작성
  reviewer: string; // 검토
  approver: string; // 승인
}

/** 안전 회의록 참석자 1명 (직위 / 성명 / 서명) */
export interface MeetingAttendee {
  id: string;
  position: string; // 직위
  name: string; // 성명
  /**
   * 손글씨 서명 이미지(PNG)의 IndexedDB 키.
   * 빈 문자열이면 아직 서명하지 않은 상태입니다.
   * (본문은 IndexedDB, 키만 LocalStorage 에 보관합니다)
   */
  signatureKey: string;
  /** 서명을 확정한 시각 (ISO). 누가 언제 서명했는지 확인용 */
  signedAt: string;
}

/**
 * 안전 회의록 (양식 SCM-02-2.00 / 6페이지, A4 세로)
 *
 * 회의 내용은 자유 기술란이므로 textarea 한 칸으로 받습니다.
 */
export interface MeetingMinutes {
  title: string; // 제목
  docNo: string; // 우선번호
  meetingAt: string; // 회의일시
  place: string; // 회의장소
  approval: ApprovalLine;
  attendees: MeetingAttendee[]; // 12칸 (2열 × 6행)
  content: string; // 회의 내용
  remark: string; // 별첨
}

/** 위험성평가 참석자 명단 1명 (7페이지) */
export interface AttendeeListEntry {
  id: string;
  company: string; // 업체명
  jobType: string; // 직종
  name: string; // 성명
  signature: string; // 서명
}

/**
 * 위험성평가 참석자 명단 (양식 7페이지, A4 세로)
 * 양식은 40칸(2열 × 20행) 고정입니다.
 */
export interface AttendeeList {
  year: string;
  month: string;
  day: string;
  entries: AttendeeListEntry[];
}

/** 사진대지 사진 1장. 본문(Blob)은 IndexedDB, 정보만 여기에 저장합니다. */
export interface PhotoSheetItem {
  id: string;
  date: string; // 일자
  location: string; // 위치
  caption: string; // 사진설명
  description: string; // 안전시설 점검내용 (모니터링 사진대지)
  storageKey: string; // IndexedDB 파일 키
  fileName: string;
}

/**
 * 사진대지 (양식 3·4페이지)
 *  - meeting   : [KOSAH-MS 관련 위험성평가 회의]  (3페이지, A4 세로)
 *  - monitoring: 모니터링 안전점검 사진대지        (4페이지, A4 가로)
 */
export interface PhotoSheet {
  title: string;
  kind: 'meeting' | 'monitoring';
  constructionName: string; // 공사명 / 현장명
  items: PhotoSheetItem[];
}

/**
 * ( ) 월 안전보건 일정 (양식 SCM-005-2.00 / 9페이지, A4 가로)
 * 일자별로 적는 내용은 notes['YYYY-MM-DD'] 에 보관합니다.
 */
export interface SafetySchedule {
  year: string;
  month: string;
  approval: {
    writer: string; // 작성
    review1: string; // 검토
    review2: string;
    review3: string;
    approver: string; // 승인
  };
  notes: Record<string, string>;
}

/** 공사 공정표 1행 (공종 1개) */
export interface WorkScheduleRow {
  id: string;
  workType: string; // 공 종 (작업명)
  location: string; // 작업 위치
  worker: string; // 담당 (업체 / 팀)
  startDate: string; // 작업 시작일 (yyyy-mm-dd) — 막대 시작
  endDate: string; // 작업 종료일 (yyyy-mm-dd) — 막대 끝
  note: string; // 비고
}

/**
 * 공사 공정표 (A4 가로)
 *
 * 공종별 작업 기간을 일자 칸에 막대로 표시합니다.
 * 본사 모니터링 확인 항목에 들어가는 서식입니다.
 */
export interface WorkSchedule {
  title: string;
  constructionName: string; // 현장명 / 공사명
  writtenAt: string; // 작성일 (yyyy-mm-dd)
  periodStart: string; // 공정 기간 시작 (yyyy-mm-dd)
  periodEnd: string; // 공정 기간 종료 (yyyy-mm-dd)
  approval: ApprovalLine;
  rows: WorkScheduleRow[];
}

/**
 * 등록부 1건에 딸린 부속 서식 묶음.
 * '한곳에서 순서대로 작성'하는 마법사의 저장 단위입니다.
 */
export interface ReportBundle {
  assessmentId: string;
  siteId: number;
  siteName: string;
  meeting: MeetingMinutes;
  attendees: AttendeeList;
  /** 사진대지 2장 — [0] 회의(3페이지), [1] 모니터링 안전점검(4페이지) */
  photoSheets: PhotoSheet[];
  /** 공사 공정표 (A4 가로) */
  workSchedule: WorkSchedule;
  schedule: SafetySchedule;
  /** 게시글 등록 시각 (없으면 미등록) */
  registeredAt?: string;
  updatedAt: string;
}

/* ================================================================== */
/* 본사 게시판 (공지 · 안전보건경영매뉴얼 · 각종 양식)                   */
/* ================================================================== */

/**
 * 본사 게시판 분류.
 * 현장 문서보관함의 분류와는 성격이 달라 별도로 관리합니다.
 * (현장 문서 = 현장이 쌓는 기록물 / 본사 게시판 = 본사가 배포하는 지침·양식)
 */
export interface HqCategory {
  key: string;
  icon: string;
  color: string;
  desc: string;
  createdAt?: string;
}

/** 본사 게시판 첨부파일 1건 (본문은 IndexedDB, 정보만 LocalStorage) */
export interface HqAttachment {
  id: string;
  fileName: string;
  fileSize: number;
  fileType: string;
  storageKey: string;
  uploadedAt: string;
}

/** 게시글 상태 — active = 최신본, archived = 구본(개정 전) */
export type HqPostStatus = 'active' | 'archived';

/**
 * 본사 게시판 글 1건.
 *
 * 양식·매뉴얼은 개정이 생명이므로 **버전**과 **개정 이력**을 함께 보관합니다.
 * 같은 자료의 개정본은 `seriesId` 로 묶이고, 새 버전을 올리면
 * 이전 글의 status 가 `archived`(구본)로 내려갑니다.
 */
export interface HqPost {
  id: string;
  category: string;
  subcategory?: string;
  title: string;
  /** 공지 본문 (양식은 비어 있어도 됩니다) */
  body?: string;
  attachments: HqAttachment[];

  /* ---------- 개정 관리 ---------- */
  /** 같은 자료의 개정 이력을 묶는 키 */
  seriesId: string;
  version: string; // 예: v1.2
  /** 이번 개정에서 무엇이 바뀌었는지 한 줄 요약 */
  revisionSummary?: string;
  status: HqPostStatus;
  /** 시행일 (yyyy-mm-dd) */
  effectiveDate?: string;
  /** 법령 근거 (예: 산업안전보건법 제29조) */
  legalBasis?: string;

  /* ---------- 노출 / 확인 ---------- */
  pinned?: boolean; // 목록 최상단 고정
  important?: boolean; // 중요 배지
  requireAck?: boolean; // 필독 — 현장 확인 필요

  /* ---------- 부가 ---------- */
  tags?: string[];
  author: string;
  views: number;
  createdAt: string;
  updatedAt: string;
}

/** 필독 공지 확인 기록 (현장 1곳당 1건) */
export interface HqAck {
  id: string;
  postId: string;
  siteId: number;
  siteName: string;
  ackedBy: string;
  ackedAt: string;
}

/** 필독 공지 확인 현황 요약 */
export interface HqAckSummary {
  requireAck: boolean;
  totalSites: number;
  ackedSites: number;
  rate: number; // 0~100
  acks: HqAck[];
  pendingSites: { id: number; name: string }[];
}

/* ------------------------------------------------------------------ */
/* 현장소장 안전보건 경영방침 (현장별)                                   */
/* ------------------------------------------------------------------ */

/**
 * 현장소장 안전보건 경영방침
 *
 * 회사 서식(표제 박스 + 안전보건 방침 / 목표 / 세부추진계획 + 서명)을
 * 그대로 재현해 A4 1장으로 출력하는 문서입니다.
 */
/** 점검주기 선택지 */
export const POLICY_CHECK_CYCLES = [
  '수시',
  '매일',
  '매주',
  '격주',
  '매월',
  '월 1회',
  '월 2회',
  '분기',
  '분기 1회',
  '반기',
  '반기 1회',
  '연간',
  '연 1회',
] as const;

export type PolicyCheckCycle = (typeof POLICY_CHECK_CYCLES)[number];

/**
 * 세부추진계획표 한 행
 *
 * 회사 서식(2027년 샘플)의 열 구성을 그대로 따릅니다.
 *  세부추진계획 · 관리담당 · 점검주기 · 배점 · 세부평가기준 · 증빙서류
 *  · 점검주기표(1~12월) · 비고
 */
export interface SiteSafetyPolicyPlanRow {
  id: string;
  /** 세부추진계획 (여러 줄 입력 — 줄바꿈으로 구분) */
  plan: string;
  /** 관리담당 */
  owner: string;
  /** 점검주기 (POLICY_CHECK_CYCLES 중 하나 또는 직접 입력) */
  cycle: string;
  /** 배점 (만점 기준 점수) */
  weight: number;
  /** 세부평가기준 (득점 구간별 기준 — 여러 줄) */
  criteria: string;
  /** 증빙서류 (여러 줄) */
  evidence: string;
  /**
   * 점검주기표 — 12칸(1~12월)의 배점.
   * 0 이면 그 달은 미실시(빈칸), 값이 있으면 그 달 목표점수에 더해집니다.
   */
  months: number[];
  /**
   * 월별 취득점수(실적) — 12칸(1~12월).
   *
   * 목표점수(months)는 세부추진계획표에서 정하고, 실제로 받은 점수는
   * 성과평가표에서 같은 항목·같은 칸에 입력합니다. 두 문서가 같은 행을
   * 공유하므로 항목이 어긋날 수 없습니다.
   */
  scores: number[];
  /** 비고 */
  note: string;
}

/** 작성한 문서의 내용 스냅샷 — 게시글로 등록되는 시점의 문서 원본 */
export interface SiteSafetyPolicyDocSnapshot {
  /** 표제 */
  title: string;
  /** 안전보건 방침 */
  statement: string;
  /** 안전보건 목표 */
  goal: string;
  /** 세부추진계획 */
  actionPlans: string[];
  /** 세부추진계획표 */
  planRows: SiteSafetyPolicyPlanRow[];
  /** 성과평가 기간 */
  evalTerm: string;
  /** 성과평가 종합의견 */
  evalNote: string;
  /**
   * 작성일 (YYYY-MM-DD) — 서식을 작성·서명한 날.
   * 세부추진계획표 머리말의 "작성일"과 서명란 날짜에 쓰입니다.
   */
  writtenAt: string;
  /**
   * 시행일 (YYYY-MM-DD) — 계획을 실제로 시행하는 날.
   * 작성일과 따로 정할 수 있으며, 세부추진계획표 머리말에 함께 표시됩니다.
   */
  declaredAt: string;
  /** 작성자 성명 (세부추진계획표 작성자 서명란) */
  authorName?: string;
  /** 서명 직책 */
  signerTitle: string;
  /** 서명 성명 */
  signerName: string;
  /** 도장·서명 이미지 (IndexedDB 키) */
  sealImageKey?: string;
}

/** 게시글 종류 — 직접 작성한 문서(doc) 또는 올린 파일(file) */
export type SafetyPolicyPostKind = 'file' | 'doc';

/** 문서별 게시판에 올린 자료 (파일 본문은 IndexedDB) */
export interface SiteSafetyPolicyBoardPost {
  id: string;
  /** 게시글 종류 (기본값 file) */
  kind?: SafetyPolicyPostKind;
  /** 게시글 제목 */
  title: string;
  /** 원본 파일명 (작성 문서는 빈 값) */
  fileName: string;
  /** IndexedDB 파일 키 (작성 문서는 빈 값) */
  storageKey: string;
  /** 파일 크기 (byte, 작성 문서는 0) */
  size: number;
  /** 작성자 */
  author: string;
  /** 등록일시 (ISO) */
  createdAt: string;
  /** 마지막 수정일시 (ISO, 수정한 적이 있을 때만) */
  updatedAt?: string;
  /** 작성한 문서 내용 (kind === 'doc' 일 때) */
  content?: SiteSafetyPolicyDocSnapshot;
}

/** 인쇄 용지 */
export type PolicyPaper = 'A4' | 'A3';

/** 경영방침 관련 문서 종류 */
export type PolicyDocKind = 'policy' | 'plan' | 'eval';

export interface SiteSafetyPolicy {
  siteId: number;
  siteName: string;
  /** 표제 (기본값: 현장소장 안전보건 경영방침) */
  title: string;
  /** 안전보건 방침 (한 줄 선언문) */
  statement: string;
  /** 안전보건 목표 */
  goal: string;
  /** 세부추진계획 — 화면에서는 첫째·둘째·셋째 … 로 번호를 붙입니다 */
  actionPlans: string[];
  /** 세부추진계획표 (관리담당·점검주기 포함) — 성과평가표가 같은 행을 사용합니다 */
  planRows: SiteSafetyPolicyPlanRow[];
  /** 성과평가 기간 (예: 2026년 상반기) */
  evalTerm: string;
  /** 성과평가 종합 의견 */
  evalNote: string;
  /**
   * 작성일 (YYYY-MM-DD) — 서식을 작성·서명한 날.
   * 경영방침 서명란과 세부추진계획표 머리말의 "작성일"에 쓰입니다.
   */
  writtenAt: string;
  /**
   * 시행일 (YYYY-MM-DD) — 계획을 실제로 시행하는 날.
   * 세부추진계획표에서는 작성일과 따로 입력하며 머리말에 함께 표시됩니다.
   */
  declaredAt: string;
  /** 작성자 성명 (세부추진계획표 작성자 서명란) */
  authorName: string;
  /** 서명 직책 (기본값: 현장소장) */
  signerTitle: string;
  /** 서명 성명 */
  signerName: string;
  /** 도장·서명 이미지 (IndexedDB 키) — 선택 */
  sealImageKey?: string;
  /** 인쇄 용지 설정 (문서별 A4/A3) */
  paper: Record<PolicyDocKind, PolicyPaper>;
  /** 문서별 게시판에 올린 자료 */
  boards: Record<PolicyDocKind, SiteSafetyPolicyBoardPost[]>;
  updatedAt: string;
}
