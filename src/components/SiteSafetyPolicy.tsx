import React, { useState, useEffect, useRef } from 'react';
import {
  SiteSafetyPolicy as SafetyPolicyData,
  SiteSafetyPolicyPlanRow,
  SiteSafetyPolicyEvalItem,
  SiteSafetyPolicyBoardPost,
  SiteSafetyPolicyDocSnapshot,
  PolicyDocKind,
  PolicyPaper,
  POLICY_CHECK_CYCLES,
} from '../types';
import {
  getSafetyPolicy,
  saveSafetyPolicy,
  createEmptySafetyPolicy,
  koreanOrdinal,
  formatPolicyDate,
  createPlanRow,
  createEvalItem,
  sumEvalWeight,
  sumEvalScore,
  evalRate,
  monthCheckCount,
  checkedMonthCount,
  POLICY_MONTHS,
  emptyMonths,
  planMonthTargets,
  planMonthRate,
  sumPlanWeight,
  planYearRate,
} from '../utils/safetyPolicyStorage';
import {
  putFile,
  getFile,
  deleteFile,
  generateStorageKey,
  isAllowedFile,
  formatFileSize,
  getFileMeta,
  MAX_FILE_SIZE,
} from '../utils/documentStorage';
import { isAuthenticated } from '../utils/auth';
import './SiteSafetyPolicy.css';

interface SiteSafetyPolicyProps {
  siteId: number;
  siteName: string;
  /** 현장 기본정보의 현장소장 성명 (서명 기본값) */
  siteManager?: string;
}

const MAX_SEAL_SIZE = 3 * 1024 * 1024; // 3MB

/** 문서 탭 정의 */
const DOC_TABS: { kind: PolicyDocKind; label: string; desc: string }[] = [
  { kind: 'policy', label: '경영방침', desc: '방침 · 목표 · 세부추진계획' },
  { kind: 'plan', label: '세부추진계획표', desc: '관리담당 · 점검주기 · 점검방법' },
  { kind: 'eval', label: '성과평가표', desc: '배점 · 월별 실적 · 획득점수' },
];

const docTitle = (data: SafetyPolicyData, kind: PolicyDocKind): string => {
  if (kind === 'plan') return '현장소장 안전보건경영 방침 및 목표에 따른 세부추진계획표';
  if (kind === 'eval') return '현장소장 안전보건경영 성과평가표';
  return data.title || '현장소장 안전보건 경영방침';
};

/** 점검주기 선택지 (저장된 값이 목록에 없으면 함께 노출) */
const cycleOptions = (current: string): string[] => {
  const list: string[] = [...POLICY_CHECK_CYCLES];
  if (current && !list.includes(current)) list.push(current);
  return list;
};

/** 2026.11.21 형태의 표기 */
const formatBoardDate = (iso: string): string => {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}.${pad(d.getMonth() + 1)}.${pad(d.getDate())}`;
};

/**
 * 목적격 조사(을/를)를 받침 유무에 맞춰 붙입니다.
 * (경영방침 → 경영방침을, 세부추진계획표 → 세부추진계획표를)
 */
const withObjectParticle = (word: string): string => {
  const last = word.trim().slice(-1);
  if (!last) return word;
  const code = last.charCodeAt(0);
  /* 한글 음절이 아니면 무난한 쪽(를)으로 둡니다. */
  if (code < 0xac00 || code > 0xd7a3) return `${word}를`;
  const hasFinal = (code - 0xac00) % 28 !== 0;
  return `${word}${hasFinal ? '을' : '를'}`;
};

/** 작성한 문서 → 게시글에 보관할 내용 스냅샷 */
const buildDocSnapshot = (data: SafetyPolicyData): SiteSafetyPolicyDocSnapshot => ({
  title: data.title,
  statement: data.statement,
  goal: data.goal,
  actionPlans: data.actionPlans,
  planRows: data.planRows,
  planScores: data.planScores,
  evalItems: data.evalItems,
  evalTerm: data.evalTerm,
  evalNote: data.evalNote,
  declaredAt: data.declaredAt,
  authorName: data.authorName,
  signerTitle: data.signerTitle,
  signerName: data.signerName,
  sealImageKey: data.sealImageKey,
});

/** 게시글 스냅샷 → 서식 출력용 문서 */
const postToDoc = (post: SiteSafetyPolicyBoardPost, base: SafetyPolicyData): SafetyPolicyData => ({
  ...base,
  ...(post.content ?? {}),
  siteId: base.siteId,
  siteName: base.siteName,
  paper: base.paper,
  boards: base.boards,
});

/** 문서 종류별 기본 게시글 제목 */
const defaultPostTitle = (kind: PolicyDocKind): string => {
  const date = new Date();
  const stamp = `${date.getFullYear()}년 ${date.getMonth() + 1}월`;
  if (kind === 'plan') return `${stamp} 세부추진계획표`;
  if (kind === 'eval') return `${stamp} 성과평가표`;
  return `${stamp} 안전보건 경영방침`;
};

/**
 * 현장별 현장소장 안전보건 경영방침 (3종 문서)
 *
 * 1) 경영방침   — 회사 서식(표제 · 방침 · 목표 · 세부추진계획 · 서명)
 * 2) 세부추진계획표 — 방침·목표에 따른 추진계획별 관리담당 / 점검주기 / 점검방법 / 목표
 * 3) 성과평가표    — 평가항목별 성과지표 / 측정방법 / 배점 / 실적 / 획득점수 (합계 · 달성률)
 *
 * 문서마다 인쇄 용지(A4 / A3)를 따로 지정할 수 있고, 화면에 보이는 문서가 그대로 출력됩니다.
 */
const SiteSafetyPolicy: React.FC<SiteSafetyPolicyProps> = ({ siteId, siteName, siteManager }) => {
  const [policy, setPolicy] = useState<SafetyPolicyData>(() => getSafetyPolicy(siteId, siteName));
  const [docKind, setDocKind] = useState<PolicyDocKind>('policy');
  /** 게시글(기본) / 서식(회사 기본 서식 미리보기) */
  const [view, setView] = useState<'doc' | 'board'>('board');
  /** 작성 중 여부 */
  const [writing, setWriting] = useState(false);
  /** 수정 중인 게시글 id (새로 작성할 때는 빈 값) */
  const [editingPostId, setEditingPostId] = useState('');
  /** 작성 중인 문서 */
  const [draft, setDraft] = useState<SafetyPolicyData | null>(null);
  /** 작성한 문서의 게시글 제목 */
  const [postTitle, setPostTitle] = useState('');
  /** 게시판에서 열어 본 게시글 (문서 게시글) */
  const [viewPost, setViewPost] = useState<SiteSafetyPolicyBoardPost | null>(null);
  const [postSealUrl, setPostSealUrl] = useState('');
  /** 게시글 문서만 인쇄하는 중 */
  const [printPost, setPrintPost] = useState(false);
  /** 방금 등록한 게시글 강조 */
  const [highlightId, setHighlightId] = useState('');
  const [error, setError] = useState('');
  const [sealUrl, setSealUrl] = useState('');
  const [sealUploading, setSealUploading] = useState(false);
  const sealInputRef = useRef<HTMLInputElement>(null);
  const boardRef = useRef<HTMLDivElement>(null);

  /* 게시판 업로드 */
  const [boardTitle, setBoardTitle] = useState('');
  const [boardFile, setBoardFile] = useState<File | null>(null);
  const [boardUploading, setBoardUploading] = useState(false);
  const boardFileRef = useRef<HTMLInputElement>(null);

  const canManage = isAuthenticated();
  const current = writing && draft ? draft : policy;
  const paper: PolicyPaper = current.paper[docKind];
  const boardPosts = policy.boards[docKind];
  const docLabel = DOC_TABS.find(tab => tab.kind === docKind)?.label ?? '';

  /* 현장 변경 시 다시 읽기 */
  useEffect(() => {
    setPolicy(getSafetyPolicy(siteId, siteName));
    setWriting(false);
    setDraft(null);
    setPostTitle('');
    setViewPost(null);
    setHighlightId('');
    setError('');
  }, [siteId, siteName]);

  /* 도장 이미지 불러오기 */
  useEffect(() => {
    let revoked = '';
    let cancelled = false;

    const load = async () => {
      if (!policy.sealImageKey) {
        setSealUrl('');
        return;
      }
      const blob = await getFile(policy.sealImageKey);
      if (!blob || cancelled) return;
      const url = URL.createObjectURL(blob);
      revoked = url;
      setSealUrl(url);
    };
    load();

    return () => {
      cancelled = true;
      if (revoked) URL.revokeObjectURL(revoked);
    };
  }, [policy.sealImageKey]);

  /* 게시글로 등록된 문서의 도장 이미지 불러오기 */
  useEffect(() => {
    let revoked = '';
    let cancelled = false;
    const key = viewPost?.content?.sealImageKey;

    const load = async () => {
      if (!key) {
        setPostSealUrl('');
        return;
      }
      const blob = await getFile(key);
      if (!blob || cancelled) return;
      const url = URL.createObjectURL(blob);
      revoked = url;
      setPostSealUrl(url);
    };
    load();

    return () => {
      cancelled = true;
      if (revoked) URL.revokeObjectURL(revoked);
    };
  }, [viewPost]);

  /* ---------------- 인쇄 용지 ---------------- */
  const changePaper = (next: PolicyPaper) => {
    const nextPolicy: SafetyPolicyData = {
      ...policy,
      paper: { ...policy.paper, [docKind]: next },
    };
    saveSafetyPolicy(nextPolicy);
    setPolicy(nextPolicy);
    setDraft(d => (d ? { ...d, paper: { ...d.paper, [docKind]: next } } : d));
  };

  /* ---------------- 작성 (새 문서 → 게시글) ---------------- */
  const startWrite = () => {
    if (!canManage) {
      alert('문서 작성은 관리자 로그인 후 가능합니다.');
      return;
    }
    /* 회사 서식 기본값에서 새로 작성합니다. (기존 문서를 고치지 않습니다) */
    const base = createEmptySafetyPolicy(siteId, siteName, siteManager || '');
    setDraft({ ...base, paper: policy.paper, boards: policy.boards });
    setEditingPostId('');
    setPostTitle(defaultPostTitle(docKind));
    setViewPost(null);
    setHighlightId('');
    setError('');
    setWriting(true);
    setView('doc');
  };

  /* ---------------- 수정 (게시글로 등록한 문서를 다시 편집) ---------------- */
  const startEdit = (post: SiteSafetyPolicyBoardPost) => {
    if (!canManage) {
      alert('문서 수정은 관리자 로그인 후 가능합니다.');
      return;
    }
    if (!post.content) {
      setError('이 게시글에는 문서 내용이 없어 수정할 수 없습니다.');
      return;
    }
    /* 게시글에 보관된 내용을 편집 초안으로 되살립니다.
       (용지·게시판처럼 문서에 속하지 않는 값은 현재 설정을 그대로 씁니다) */
    const base = createEmptySafetyPolicy(siteId, siteName, siteManager || '');
    setDraft({
      ...base,
      ...post.content,
      siteId: base.siteId,
      siteName: base.siteName,
      paper: policy.paper,
      boards: policy.boards,
      updatedAt: base.updatedAt,
    });
    setEditingPostId(post.id);
    setPostTitle(post.title);
    setViewPost(null);
    setHighlightId('');
    setError('');
    setWriting(true);
    setView('doc');
    window.setTimeout(() => {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }, 40);
  };

  const cancelWrite = () => {
    setDraft(null);
    setWriting(false);
    setEditingPostId('');
    setPostTitle('');
    setError('');
  };

  /** 입력값 정리 (빈 행 제거 · 공백 제거) */
  const cleanDraft = (data: SafetyPolicyData): SafetyPolicyData => ({
    ...data,
    title: data.title.trim(),
    statement: data.statement.trim(),
    goal: data.goal.trim(),
    actionPlans: data.actionPlans.map(p => p.trim()).filter(Boolean),
    planRows: data.planRows
      .map(row => ({
        ...row,
        plan: row.plan.trim(),
        owner: row.owner.trim(),
        cycle: row.cycle.trim(),
        criteria: row.criteria.trim(),
        evidence: row.evidence.trim(),
        note: row.note.trim(),
      }))
      .filter(row => row.plan || row.owner || row.criteria || row.evidence || row.note),
    evalItems: data.evalItems
      .map(item => ({
        ...item,
        item: item.item.trim(),
        indicator: item.indicator.trim(),
        method: item.method.trim(),
        result: item.result.trim(),
        note: item.note.trim(),
      }))
      .filter(item => item.item || item.indicator || item.method || item.result || item.weight),
    evalTerm: data.evalTerm.trim(),
    evalNote: data.evalNote.trim(),
    authorName: data.authorName.trim(),
    signerTitle: data.signerTitle.trim(),
    signerName: data.signerName.trim(),
  });

  /** 작성 완료 → 게시글로 등록(또는 수정)하고 게시판으로 이동 */
  const submitWrite = () => {
    if (!draft) return;
    if (!postTitle.trim()) {
      setError('게시글 제목을 입력해주세요.');
      return;
    }
    if (docKind === 'policy' && !draft.statement.trim() && !draft.goal.trim()) {
      setError('안전보건 방침 또는 목표를 입력해주세요.');
      return;
    }

    const cleaned = cleanDraft(draft);
    const isEdit = !!editingPostId;
    const editingPost = isEdit
      ? policy.boards[docKind].find(p => p.id === editingPostId)
      : undefined;

    /* 수정: 기존 게시글의 id · 등록일 · 작성자는 그대로 두고 내용만 바꿉니다.
       새로 작성: 새 게시글을 만들어 목록 맨 앞에 넣습니다. */
    const post: SiteSafetyPolicyBoardPost = isEdit
      ? {
          ...(editingPost ?? {}),
          id: editingPostId,
          kind: 'doc',
          title: postTitle.trim(),
          fileName: '',
          storageKey: '',
          size: 0,
          author: editingPost?.author || '관리자',
          createdAt: editingPost?.createdAt || new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          content: buildDocSnapshot(cleaned),
        }
      : {
          id: `bd-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
          kind: 'doc',
          title: postTitle.trim(),
          fileName: '',
          storageKey: '',
          size: 0,
          author: '관리자',
          createdAt: new Date().toISOString(),
          content: buildDocSnapshot(cleaned),
        };

    const nextList = isEdit
      ? policy.boards[docKind].map(p => (p.id === editingPostId ? post : p))
      : [post, ...policy.boards[docKind]];

    const nextPolicy: SafetyPolicyData = {
      ...policy,
      boards: { ...policy.boards, [docKind]: nextList },
    };
    saveSafetyPolicy(nextPolicy);
    setPolicy(getSafetyPolicy(siteId, siteName));
    setWriting(false);
    setDraft(null);
    setEditingPostId('');
    setPostTitle('');
    setError('');
    /* 등록·수정한 문서를 게시글로 열어 줍니다. */
    setViewPost(post);
    setHighlightId(post.id);
    setView('board');
    window.setTimeout(() => {
      boardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 60);
  };

  const setField = <K extends keyof SafetyPolicyData>(key: K, value: SafetyPolicyData[K]) => {
    setDraft(d => (d ? { ...d, [key]: value } : d));
  };

  /* ---------------- 세부추진계획 (경영방침 본문) ---------------- */
  const setPlan = (index: number, value: string) => {
    setDraft(d => {
      if (!d) return d;
      const next = [...d.actionPlans];
      next[index] = value;
      return { ...d, actionPlans: next };
    });
  };

  const addPlan = () => {
    setDraft(d => (d ? { ...d, actionPlans: [...d.actionPlans, ''] } : d));
  };

  const removePlan = (index: number) => {
    setDraft(d => {
      if (!d) return d;
      return { ...d, actionPlans: d.actionPlans.filter((_, i) => i !== index) };
    });
  };

  const movePlan = (index: number, direction: -1 | 1) => {
    setDraft(d => {
      if (!d) return d;
      const target = index + direction;
      if (target < 0 || target >= d.actionPlans.length) return d;
      const next = [...d.actionPlans];
      [next[index], next[target]] = [next[target], next[index]];
      return { ...d, actionPlans: next };
    });
  };

  /* ---------------- 세부추진계획표 ---------------- */
  const updatePlanRow = (index: number, patch: Partial<SiteSafetyPolicyPlanRow>) => {
    setDraft(d => {
      if (!d) return d;
      return {
        ...d,
        planRows: d.planRows.map((row, i) => (i === index ? { ...row, ...patch } : row)),
      };
    });
  };

  const addPlanRow = () => {
    setDraft(d => (d ? { ...d, planRows: [...d.planRows, createPlanRow()] } : d));
  };

  const removePlanRow = (index: number) => {
    setDraft(d => {
      if (!d) return d;
      return { ...d, planRows: d.planRows.filter((_, i) => i !== index) };
    });
  };

  const movePlanRow = (index: number, direction: -1 | 1) => {
    setDraft(d => {
      if (!d) return d;
      const target = index + direction;
      if (target < 0 || target >= d.planRows.length) return d;
      const next = [...d.planRows];
      [next[index], next[target]] = [next[target], next[index]];
      return { ...d, planRows: next };
    });
  };

  /* ---------------- 성과평가표 ---------------- */
  const updateEvalItem = (index: number, patch: Partial<SiteSafetyPolicyEvalItem>) => {
    setDraft(d => {
      if (!d) return d;
      return {
        ...d,
        evalItems: d.evalItems.map((item, i) => (i === index ? { ...item, ...patch } : item)),
      };
    });
  };

  const addEvalItem = () => {
    setDraft(d => (d ? { ...d, evalItems: [...d.evalItems, createEvalItem()] } : d));
  };

  const removeEvalItem = (index: number) => {
    setDraft(d => {
      if (!d) return d;
      return { ...d, evalItems: d.evalItems.filter((_, i) => i !== index) };
    });
  };

  const moveEvalItem = (index: number, direction: -1 | 1) => {
    setDraft(d => {
      if (!d) return d;
      const target = index + direction;
      if (target < 0 || target >= d.evalItems.length) return d;
      const next = [...d.evalItems];
      [next[index], next[target]] = [next[target], next[index]];
      return { ...d, evalItems: next };
    });
  };

  /** 월별 실적 체크 토글 */
  const toggleEvalMonth = (index: number, monthIndex: number) => {
    setDraft(d => {
      if (!d) return d;
      return {
        ...d,
        evalItems: d.evalItems.map((item, i) => {
          if (i !== index) return item;
          const months = Array.from({ length: 12 }, (_, m) =>
            m === monthIndex ? !item.months[m] : item.months[m] === true,
          );
          return { ...item, months };
        }),
      };
    });
  };

  /** 한 항목의 실적을 12개월 전체 선택/해제 */
  const toggleAllMonths = (index: number, checked: boolean) => {
    setDraft(d => {
      if (!d) return d;
      return {
        ...d,
        evalItems: d.evalItems.map((item, i) =>
          i === index ? { ...item, months: emptyMonths().map(() => checked) } : item,
        ),
      };
    });
  };

  /* ---------------- 도장 이미지 ---------------- */
  const handleSealUpload = async (fileList: FileList | null) => {
    const file = fileList && fileList[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setError('도장·서명은 이미지 파일만 올릴 수 있습니다.');
      return;
    }
    if (file.size > MAX_SEAL_SIZE) {
      setError('도장·서명 이미지는 3MB 이하만 올릴 수 있습니다.');
      return;
    }

    setSealUploading(true);
    setError('');
    try {
      const key = generateStorageKey(file.name || 'seal.png');
      await putFile(key, file);
      /* 편집 중 기존 도장이 있으면 새 파일로 교체합니다. */
      const previous = draft?.sealImageKey;
      if (previous && previous !== key) {
        await deleteFile(previous).catch(() => undefined);
      }
      setDraft(d => (d ? { ...d, sealImageKey: key } : d));
    } catch {
      setError('도장 이미지를 올리지 못했습니다.');
    } finally {
      setSealUploading(false);
    }
  };

  const removeSeal = async () => {
    if (!draft?.sealImageKey) return;
    if (!confirm('등록한 도장·서명 이미지를 삭제하시겠습니까?')) return;
    await deleteFile(draft.sealImageKey).catch(() => undefined);
    setDraft(d => (d ? { ...d, sealImageKey: undefined } : d));
  };

  /* ---------------- 게시판 (문서별 자료 올리기) ---------------- */
  const handleBoardUpload = async () => {
    if (!canManage) {
      alert('게시판 자료 등록은 관리자 로그인 후 가능합니다.');
      return;
    }
    if (!boardFile) {
      setError('올릴 파일을 선택해주세요.');
      return;
    }
    if (!isAllowedFile(boardFile.name)) {
      setError('허용되지 않는 파일 형식입니다. (PDF · 한글 · 워드 · 엑셀 · 이미지 등)');
      return;
    }
    if (boardFile.size > MAX_FILE_SIZE) {
      setError('파일은 50MB 이하만 올릴 수 있습니다.');
      return;
    }

    setBoardUploading(true);
    setError('');
    try {
      const key = generateStorageKey(boardFile.name);
      await putFile(key, boardFile);
      const post: SiteSafetyPolicyBoardPost = {
        id: `bd-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
        title: boardTitle.trim() || boardFile.name,
        fileName: boardFile.name,
        storageKey: key,
        size: boardFile.size,
        author: '관리자',
        createdAt: new Date().toISOString(),
      };
      const nextPolicy: SafetyPolicyData = {
        ...policy,
        boards: {
          ...policy.boards,
          [docKind]: [post, ...policy.boards[docKind]],
        },
      };
      saveSafetyPolicy(nextPolicy);
      setPolicy(getSafetyPolicy(siteId, siteName));
      setDraft(d =>
        d
          ? {
              ...d,
              boards: { ...d.boards, [docKind]: [post, ...d.boards[docKind]] },
            }
          : d,
      );
      setBoardTitle('');
      setBoardFile(null);
      if (boardFileRef.current) boardFileRef.current.value = '';
    } catch {
      setError('파일을 올리지 못했습니다.');
    } finally {
      setBoardUploading(false);
    }
  };

  /** 게시판 자료 내려받기 */
  const handleBoardDownload = async (post: SiteSafetyPolicyBoardPost) => {
    const blob = await getFile(post.storageKey);
    if (!blob) {
      setError('파일을 찾을 수 없습니다.');
      return;
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = post.fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  /** 게시글 삭제 (작성 문서 · 올린 파일 모두) */
  const handleBoardRemove = async (post: SiteSafetyPolicyBoardPost) => {
    if (!canManage) {
      alert('게시글 삭제는 관리자 로그인 후 가능합니다.');
      return;
    }
    if (!confirm(`"${post.title}" 게시글을 삭제하시겠습니까?`)) return;

    if (post.storageKey) {
      await deleteFile(post.storageKey).catch(() => undefined);
    }
    /* 작성 문서에만 쓰인 도장 이미지는 함께 정리합니다. */
    const sealKey = post.content?.sealImageKey;
    if (sealKey && sealKey !== policy.sealImageKey) {
      await deleteFile(sealKey).catch(() => undefined);
    }
    if (viewPost?.id === post.id) setViewPost(null);

    const nextPolicy: SafetyPolicyData = {
      ...policy,
      boards: {
        ...policy.boards,
        [docKind]: policy.boards[docKind].filter(p => p.id !== post.id),
      },
    };
    saveSafetyPolicy(nextPolicy);
    setPolicy(getSafetyPolicy(siteId, siteName));
    setDraft(d =>
      d
        ? {
            ...d,
            boards: { ...d.boards, [docKind]: d.boards[docKind].filter(p => p.id !== post.id) },
          }
        : d,
    );
  };

  /* ---------------- 인쇄 ---------------- */
  const handlePrint = () => {
    if (writing) {
      alert('작성을 마치고 게시글로 등록한 뒤 출력해주세요.');
      return;
    }
    if (view === 'board') {
      if (viewPost?.content) {
        handlePostPrint();
        return;
      }
      alert('게시글의 [보기] 버튼으로 문서를 연 뒤 인쇄해주세요.');
      return;
    }
    window.print();
  };

  /** 게시글로 등록된 문서 인쇄 — 그 문서만 출력합니다. */
  const handlePostPrint = () => {
    setPrintPost(true);
    window.setTimeout(() => {
      window.print();
      window.setTimeout(() => setPrintPost(false), 300);
    }, 80);
  };

  /* ---------------- 공통 조각 ---------------- */
  const signBlock = (data: SafetyPolicyData, seal: string) => (
    <div className="sp-sign">
      <span className="sp-sign-date">{formatPolicyDate(data.declaredAt)}</span>
      <span className="sp-sign-role">
        {data.signerTitle || '현장소장'}
        <strong className="sp-sign-name">{data.signerName || ''}</strong>
      </span>
      {seal ? (
        <img className="sp-sign-seal" src={seal} alt="도장" />
      ) : (
        <span className="sp-sign-mark">(인)</span>
      )}
    </div>
  );

  const sheetClass = (kind: PolicyDocKind, variant?: 'post') => {
    const p = current.paper[kind];
    return `sp-sheet${p === 'A3' ? ' is-a3' : ' is-a4'}${variant === 'post' ? ' is-post' : ''}`;
  };

  /* ---------------- 서식 1 : 경영방침 ---------------- */
  const policySheet = (data: SafetyPolicyData, seal: string, variant?: 'post') => {
    const plans = data.actionPlans.filter(p => p.trim());
    return (
      <div className={sheetClass('policy', variant)}>
        <div className="sp-title-box">
          <h1 className="sp-title">{docTitle(data, 'policy')}</h1>
        </div>

        <div className="sp-body-box">
          <section className="sp-block">
            <h2 className="sp-h">안전보건 방침</h2>
            <p className="sp-line">- {data.statement || '내용을 입력해주세요.'}</p>
          </section>

          <section className="sp-block">
            <h2 className="sp-h">안전보건 목표</h2>
            <p className="sp-line">- {data.goal || '내용을 입력해주세요.'}</p>
          </section>

          <section className="sp-block sp-block-plan">
            <h2 className="sp-h">세부추진계획</h2>
            {plans.length === 0 ? (
              <p className="sp-line">내용을 입력해주세요.</p>
            ) : (
              plans.map((plan, index) => (
                <p key={index} className="sp-plan">
                  <span className="sp-plan-no">{koreanOrdinal(index)}</span>
                  <span className="sp-plan-colon"> : </span>
                  <span className="sp-plan-text">{plan}</span>
                </p>
              ))
            )}
          </section>

          {signBlock(data, seal)}
        </div>

        <div className="sp-foot">{data.siteName}</div>
      </div>
    );
  };

  /* ---------------- 서식 2 : 세부추진계획표 ---------------- */
  const planSheet = (data: SafetyPolicyData, seal: string, variant?: 'post') => {
    const rows = data.planRows;
    const targets = planMonthTargets(rows);
    const scores = data.planScores;
    const year = data.declaredAt ? data.declaredAt.slice(0, 4) : '';
    /** 여러 줄 입력 → 줄 단위 */
    const lines = (text: string) => text.split('\n').filter(line => line.trim());

    return (
      <div className={`${sheetClass('plan', variant)} sp-sheet-table sp-sheet-plan`}>
        <h1 className="sp-plan-title">
          ( {year || '　　'} ) 년도 현장소장 안전보건 목표 세부추진계획
        </h1>

        <div className="sp-plan-frame">
          <div className="sp-plan-head">
            <span className="sp-plan-head-left">현장명 : {data.siteName}</span>
            <span className="sp-plan-head-right">
              작성일 {data.declaredAt ? data.declaredAt.replace(/-/g, '-') : '-'}
            </span>
          </div>

          <div className="sp-plan-goal">안전보건목표 : {data.goal || '-'}</div>

          <div className="sp-table-scroll">
            <table className="sp-table sp-table-plan">
              <colgroup>
                <col style={{ width: '19%' }} />
                <col style={{ width: '6.5%' }} />
                <col style={{ width: '5.5%' }} />
                <col style={{ width: '3.5%' }} />
                <col style={{ width: '17.5%' }} />
                <col style={{ width: '13%' }} />
                {POLICY_MONTHS.map((_, index) => (
                  <col key={index} style={{ width: '2.4%' }} />
                ))}
                <col style={{ width: '6.2%' }} />
              </colgroup>
              <thead>
                <tr>
                  <th rowSpan={2}>세부추진계획</th>
                  <th rowSpan={2}>관리담당</th>
                  <th rowSpan={2}>점검주기</th>
                  <th rowSpan={2}>배점</th>
                  <th rowSpan={2}>세부평가기준</th>
                  <th rowSpan={2}>증빙서류</th>
                  <th colSpan={12}>점검 주기표</th>
                  <th rowSpan={2}>비고</th>
                </tr>
                <tr>
                  {POLICY_MONTHS.map(month => (
                    <th key={month} className="sp-th-month">
                      {month.replace('월', '')}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.length === 0 ? (
                  <tr>
                    <td className="sp-td-center" colSpan={19}>
                      등록된 세부추진계획이 없습니다.
                    </td>
                  </tr>
                ) : (
                  rows.map(row => (
                    <tr key={row.id}>
                      <td className="sp-td-plan">
                        {lines(row.plan).map((line, i) => (
                          <span key={i} className="sp-plan-line">
                            {line}
                          </span>
                        ))}
                      </td>
                      <td className="sp-td-center">{row.owner}</td>
                      <td className="sp-td-center">{row.cycle}</td>
                      <td className="sp-td-center">{row.weight || ''}</td>
                      <td className="sp-td-plan">
                        {lines(row.criteria).map((line, i) => (
                          <span key={i} className="sp-plan-line">
                            {line}
                          </span>
                        ))}
                      </td>
                      <td className="sp-td-plan">
                        {lines(row.evidence).map((line, i) => (
                          <span key={i} className="sp-plan-line">
                            {line}
                          </span>
                        ))}
                      </td>
                      {row.months.map((point, index) => (
                        <td key={index} className="sp-td-month">
                          {point ? point : ''}
                        </td>
                      ))}
                      <td className="sp-td-center">{row.note}</td>
                    </tr>
                  ))
                )}
              </tbody>
              <tfoot>
                <tr>
                  <td className="sp-td-center" colSpan={6}>
                    목표점수(만점)
                  </td>
                  {targets.map((target, index) => (
                    <td key={index} className="sp-td-month">
                      {target || ''}
                    </td>
                  ))}
                  <td />
                </tr>
                <tr>
                  <td className="sp-td-center" colSpan={6}>
                    취득 점수(실적)
                  </td>
                  {scores.map((score, index) => (
                    <td key={index} className="sp-td-month">
                      {score || ''}
                    </td>
                  ))}
                  <td />
                </tr>
                <tr>
                  <td className="sp-td-center" colSpan={6}>
                    환산 점수(100점 기준) 당월 취득점수 / 당월 목표점수 × 100
                  </td>
                  {targets.map((target, index) => (
                    <td key={index} className="sp-td-month">
                      {target > 0 ? planMonthRate(target, scores[index] ?? 0) : ''}
                    </td>
                  ))}
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>
        </div>

        {/* 작성자 · 현장소장 서명란 */}
        <div className="sp-plan-sign">
          <div className="sp-plan-sign-row">
            <span className="sp-plan-sign-label">작 성 자</span>
            <span className="sp-plan-sign-cell">
              <span className="sp-plan-sign-name">{data.authorName || ''}</span>
              <span className="sp-plan-sign-mark">(인)</span>
            </span>
          </div>
          <div className="sp-plan-sign-row">
            <span className="sp-plan-sign-label">{data.signerTitle || '현장소장'}</span>
            <span className="sp-plan-sign-cell">
              <span className="sp-plan-sign-name">{data.signerName || ''}</span>
              {seal ? (
                <img className="sp-plan-sign-seal" src={seal} alt="도장" />
              ) : (
                <span className="sp-plan-sign-mark">(인)</span>
              )}
            </span>
          </div>
        </div>

        <div className="sp-foot">{data.siteName}</div>
      </div>
    );
  };

  /* ---------------- 서식 3 : 성과평가표 (월별 실적 1~12월) ---------------- */
  const evalSheet = (data: SafetyPolicyData, seal: string, variant?: 'post') => {
    const items = data.evalItems;
    return (
      <div className={`${sheetClass('eval', variant)} sp-sheet-table`}>
        <div className="sp-title-box">
          <h1 className="sp-title sp-title--long">{docTitle(data, 'eval')}</h1>
        </div>

        <div className="sp-body-box sp-body-table">
          <div className="sp-meta">
            <span>현장명 : {data.siteName}</span>
            <span>평가기간 : {data.evalTerm || '-'}</span>
          </div>

          <div className="sp-table-scroll">
            <table className="sp-table sp-table-eval">
              <colgroup>
                <col style={{ width: '4%' }} />
                <col style={{ width: '15%' }} />
                <col style={{ width: '17%' }} />
                <col style={{ width: '15%' }} />
                <col style={{ width: '5%' }} />
                {POLICY_MONTHS.map((_, index) => (
                  <col key={index} style={{ width: '2.166%' }} />
                ))}
                <col style={{ width: '8%' }} />
                <col style={{ width: '10%' }} />
              </colgroup>
              <thead>
                <tr>
                  <th rowSpan={2}>연번</th>
                  <th rowSpan={2}>평가항목</th>
                  <th rowSpan={2}>성과지표</th>
                  <th rowSpan={2}>측정방법</th>
                  <th rowSpan={2}>배점</th>
                  <th colSpan={12}>월별 실적 (1 ~ 12월)</th>
                  <th rowSpan={2}>획득점수</th>
                  <th rowSpan={2}>비고</th>
                </tr>
                <tr>
                  {POLICY_MONTHS.map(month => (
                    <th key={month} className="sp-th-month">
                      {month.replace('월', '')}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {items.length === 0 ? (
                  <tr>
                    <td className="sp-td-center" colSpan={19}>
                      등록된 평가항목이 없습니다.
                    </td>
                  </tr>
                ) : (
                  items.map((item, index) => (
                    <tr key={item.id}>
                      <td className="sp-td-num">{index + 1}</td>
                      <td>{item.item}</td>
                      <td>{item.indicator}</td>
                      <td>{item.method}</td>
                      <td className="sp-td-center">{item.weight}</td>
                      {item.months.map((checked, monthIndex) => (
                        <td key={monthIndex} className={`sp-td-month${checked ? ' is-on' : ''}`}>
                          {checked ? '○' : ''}
                        </td>
                      ))}
                      <td className="sp-td-center">{item.score}</td>
                      <td className="sp-td-center">{item.note}</td>
                    </tr>
                  ))
                )}
              </tbody>
              <tfoot>
                <tr>
                  <td className="sp-td-center" colSpan={4}>
                    합 계 (달성률 {evalRate(items)}%)
                  </td>
                  <td className="sp-td-center">{sumEvalWeight(items)}</td>
                  {POLICY_MONTHS.map((month, monthIndex) => (
                    <td key={month} className="sp-td-month">
                      {monthCheckCount(items, monthIndex)}
                    </td>
                  ))}
                  <td className="sp-td-center">{sumEvalScore(items)}</td>
                  <td className="sp-td-center">{evalRate(items)}%</td>
                </tr>
              </tfoot>
            </table>
          </div>

          <div className="sp-eval-note">
            <p className="sp-line">- 종합의견 : {data.evalNote || '　'}</p>
          </div>

          {signBlock(data, seal)}
        </div>

        <div className="sp-foot">{data.siteName}</div>
      </div>
    );
  };

  const sheet = (data: SafetyPolicyData, seal: string, variant?: 'post') => {
    if (docKind === 'plan') return planSheet(data, seal, variant);
    if (docKind === 'eval') return evalSheet(data, seal, variant);
    return policySheet(data, seal, variant);
  };

  /* ---------------- 공통 서명 편집 ---------------- */
  /** withAuthor: 작성자 서명란이 있는 문서(세부추진계획표)만 작성자 입력칸을 보여줍니다. */
  const signEditor = (d: SafetyPolicyData, withAuthor = false) => (
    <>
      <div className="sp-field-row">
        <div className="sp-field">
          <label>시행일</label>
          <input
            type="date"
            value={d.declaredAt}
            onChange={e => setField('declaredAt', e.target.value)}
          />
        </div>
        {withAuthor && (
          <div className="sp-field">
            <label>작성자 성명</label>
            <input
              type="text"
              value={d.authorName}
              onChange={e => setField('authorName', e.target.value)}
              placeholder="세부추진계획표 작성자"
            />
          </div>
        )}
        <div className="sp-field">
          <label>서명 직책</label>
          <input
            type="text"
            value={d.signerTitle}
            onChange={e => setField('signerTitle', e.target.value)}
            placeholder="현장소장"
          />
        </div>
        <div className="sp-field">
          <label>서명 성명</label>
          <input
            type="text"
            value={d.signerName}
            onChange={e => setField('signerName', e.target.value)}
            placeholder="예) 홍길동"
          />
        </div>
      </div>

      <div className="sp-field">
        <label>
          도장 · 서명 이미지 <span className="sp-label-opt">(선택)</span>
        </label>
        <div className="sp-seal-row">
          {d.sealImageKey ? (
            <span className="sp-seal-on">도장 이미지 등록됨</span>
          ) : (
            <span className="sp-seal-off">등록된 도장 이미지가 없습니다.</span>
          )}
          <label className={`sp-seal-add${sealUploading ? ' is-busy' : ''}`}>
            {sealUploading ? '올리는 중…' : d.sealImageKey ? '교체' : '＋ 이미지 올리기'}
            <input
              ref={sealInputRef}
              type="file"
              accept="image/*"
              disabled={sealUploading}
              onChange={e => {
                void handleSealUpload(e.target.files);
                e.target.value = '';
              }}
            />
          </label>
          {d.sealImageKey && (
            <button type="button" className="sp-seal-remove" onClick={() => void removeSeal()}>
              삭제
            </button>
          )}
        </div>
        <p className="sp-hint">
          이미지를 올리지 않으면 서식에 <strong>(인)</strong> 표기만 남습니다. 도장이 있는 경우
          스캔·촬영한 이미지를 올려주세요. (3MB 이하)
        </p>
      </div>
    </>
  );

  /* ---------------- 편집 : 경영방침 ---------------- */
  const policyEditor = (d: SafetyPolicyData) => (
    <>
      <div className="sp-field">
        <label>표제</label>
        <input
          type="text"
          value={d.title}
          onChange={e => setField('title', e.target.value)}
          placeholder="현장소장 안전보건 경영방침"
        />
      </div>

      <div className="sp-field">
        <label>안전보건 방침</label>
        <textarea
          rows={2}
          value={d.statement}
          onChange={e => setField('statement', e.target.value)}
          placeholder="예) 적극적인 사고방식으로 전 인원이 참여하는 안전 실현"
        />
      </div>

      <div className="sp-field">
        <label>안전보건 목표</label>
        <textarea
          rows={2}
          value={d.goal}
          onChange={e => setField('goal', e.target.value)}
          placeholder="예) 참여하는 안전으로 무재해 현장 달성"
        />
      </div>

      <div className="sp-field">
        <label>세부추진계획</label>
        <div className="sp-plan-editor">
          {d.actionPlans.map((plan, index) => (
            <div key={index} className="sp-plan-row">
              <span className="sp-plan-row-no">{koreanOrdinal(index)}</span>
              <input
                type="text"
                value={plan}
                onChange={e => setPlan(index, e.target.value)}
                placeholder="추진계획을 입력하세요"
              />
              <button
                type="button"
                className="sp-row-btn"
                onClick={() => movePlan(index, -1)}
                disabled={index === 0}
                title="위로"
              >
                ↑
              </button>
              <button
                type="button"
                className="sp-row-btn"
                onClick={() => movePlan(index, 1)}
                disabled={index === d.actionPlans.length - 1}
                title="아래로"
              >
                ↓
              </button>
              <button
                type="button"
                className="sp-row-btn danger"
                onClick={() => removePlan(index)}
                title="삭제"
              >
                ×
              </button>
            </div>
          ))}
          <button type="button" className="sp-add-plan" onClick={addPlan}>
            ＋ 추진계획 추가
          </button>
        </div>
      </div>

      {signEditor(d)}
    </>
  );

  /* ---------------- 편집 : 세부추진계획표 ---------------- */
  const planEditor = (d: SafetyPolicyData) => {
    const targets = planMonthTargets(d.planRows);
    return (
      <>
        <div className="sp-field-row sp-field-row-2">
          <div className="sp-field">
            <label>안전보건목표</label>
            <input
              type="text"
              value={d.goal}
              onChange={e => setField('goal', e.target.value)}
              placeholder="예) 작업전 유해요소 제거로 무재해현장 달성"
            />
          </div>
          <div className="sp-field">
            <label>배점 합계</label>
            <input type="text" value={`${sumPlanWeight(d.planRows)}점`} readOnly />
          </div>
        </div>

        <p className="sp-hint">
          점검주기표 칸에 그 달의 <strong>배점</strong>을 적습니다. 비워 두면 그 달은 미실시입니다.
        </p>

        <div className="sp-plan-cards">
          {d.planRows.length === 0 && (
            <p className="sp-plan-empty">
              등록된 세부추진계획이 없습니다. 아래 [추진계획 행 추가]로 추가하세요.
            </p>
          )}

          {d.planRows.map((row, index) => (
            <section key={row.id} className="sp-plan-card">
              <header className="sp-plan-card-head">
                <span className="sp-plan-card-no">{index + 1}</span>
                <span className="sp-plan-card-title">세부추진계획 {index + 1}</span>
                <div className="sp-row-actions">
                  <button
                    type="button"
                    className="sp-row-btn sm"
                    onClick={() => movePlanRow(index, -1)}
                    disabled={index === 0}
                    title="위로"
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    className="sp-row-btn sm"
                    onClick={() => movePlanRow(index, 1)}
                    disabled={index === d.planRows.length - 1}
                    title="아래로"
                  >
                    ↓
                  </button>
                  <button
                    type="button"
                    className="sp-row-btn sm danger"
                    onClick={() => removePlanRow(index)}
                    title="삭제"
                  >
                    ×
                  </button>
                </div>
              </header>

              <div className="sp-plan-card-body">
                <div className="sp-plan-field">
                  <label className="sp-plan-label">세부추진계획</label>
                  <textarea
                    className="sp-cell-area"
                    rows={4}
                    value={row.plan}
                    onChange={e => updatePlanRow(index, { plan: e.target.value })}
                    placeholder={'1. 추진계획\n· 세부내용'}
                  />
                </div>

                <div className="sp-plan-pair">
                  <div className="sp-plan-field">
                    <label className="sp-plan-label">세부평가기준</label>
                    <textarea
                      className="sp-cell-area"
                      rows={5}
                      value={row.criteria}
                      onChange={e => updatePlanRow(index, { criteria: e.target.value })}
                      placeholder={'· 40점: 월 2회 실시\n· 30점: 월 1회만 실시'}
                    />
                  </div>
                  <div className="sp-plan-field">
                    <label className="sp-plan-label">증빙서류</label>
                    <textarea
                      className="sp-cell-area"
                      rows={5}
                      value={row.evidence}
                      onChange={e => updatePlanRow(index, { evidence: e.target.value })}
                      placeholder="· 근로자 위험성평가 등록부"
                    />
                  </div>
                </div>

                <div className="sp-plan-meta">
                  <div className="sp-plan-field">
                    <label className="sp-plan-label">관리담당</label>
                    <input
                      className="sp-cell-input"
                      type="text"
                      value={row.owner}
                      onChange={e => updatePlanRow(index, { owner: e.target.value })}
                      placeholder="예) 안전관리자"
                    />
                  </div>
                  <div className="sp-plan-field">
                    <label className="sp-plan-label">점검주기</label>
                    <select
                      className="sp-cell-select"
                      value={row.cycle}
                      onChange={e => updatePlanRow(index, { cycle: e.target.value })}
                    >
                      {cycleOptions(row.cycle).map(option => (
                        <option key={option} value={option}>
                          {option}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="sp-plan-field">
                    <label className="sp-plan-label">배점</label>
                    <input
                      className="sp-cell-input sp-cell-num"
                      type="number"
                      min={0}
                      value={row.weight || ''}
                      onChange={e => {
                        const next = Number(e.target.value) || 0;
                        const hadAll = row.months.every(v => v === row.weight);
                        updatePlanRow(index, {
                          weight: next,
                          // 전 월에 같은 배점이 채워져 있었으면 새 배점으로 함께 바꿉니다.
                          months: hadAll ? new Array(12).fill(next) : row.months,
                        });
                      }}
                      placeholder="0"
                    />
                  </div>
                  <div className="sp-plan-field">
                    <label className="sp-plan-label">비고</label>
                    <input
                      className="sp-cell-input"
                      type="text"
                      value={row.note}
                      onChange={e => updatePlanRow(index, { note: e.target.value })}
                      placeholder="비고"
                    />
                  </div>
                </div>

                <div className="sp-plan-months">
                  <div className="sp-plan-months-head">
                    <span className="sp-plan-label">점검주기표 — 그 달의 배점 (빈칸 = 미실시)</span>
                    <span className="sp-plan-months-sum">
                      합계 {row.months.reduce((sum, point) => sum + point, 0)}점
                    </span>
                  </div>
                  <div className="sp-plan-month-grid">
                    {POLICY_MONTHS.map((month, monthIndex) => (
                      <div key={month} className="sp-plan-month">
                        <span className="sp-plan-month-name">{month.replace('월', '')}</span>
                        <input
                          className="sp-cell-month"
                          type="number"
                          min={0}
                          aria-label={`${index + 1}번 계획 ${month} 배점`}
                          value={row.months[monthIndex] || ''}
                          onChange={e => {
                            const next = [...row.months];
                            next[monthIndex] = Number(e.target.value) || 0;
                            updatePlanRow(index, { months: next });
                          }}
                        />
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </section>
          ))}
        </div>

        <button type="button" className="sp-add-plan" onClick={addPlanRow}>
          ＋ 추진계획 행 추가
        </button>

        <h3 className="sp-eval-sub">월별 취득 점수(실적)</h3>
        <p className="sp-hint">
          그 달에 실제로 받은 점수를 적습니다. 환산점수는 취득점수 ÷ 목표점수 × 100 으로 자동
          계산됩니다. (연간 환산 {planYearRate(d.planRows, d.planScores)}%)
        </p>
        <div className="sp-table-scroll">
          <table className="sp-table sp-table-edit sp-table-scores">
            <thead>
              <tr>
                <th>구분</th>
                {POLICY_MONTHS.map(month => (
                  <th key={month}>{month.replace('월', '')}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr>
                <td className="sp-td-label">목표점수</td>
                {targets.map((target, index) => (
                  <td key={index} className="sp-td-month">
                    {target || ''}
                  </td>
                ))}
              </tr>
              <tr>
                <td className="sp-td-label">취득점수</td>
                {d.planScores.map((score, index) => (
                  <td key={index} className="sp-td-month">
                    <input
                      className="sp-cell-month"
                      type="number"
                      min={0}
                      value={score || ''}
                      onChange={e => {
                        const next = [...d.planScores];
                        next[index] = Number(e.target.value) || 0;
                        setField('planScores', next);
                      }}
                    />
                  </td>
                ))}
              </tr>
              <tr>
                <td className="sp-td-label">환산점수</td>
                {targets.map((target, index) => (
                  <td key={index} className="sp-td-month">
                    {target > 0 ? planMonthRate(target, d.planScores[index] ?? 0) : ''}
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>

        {signEditor(d, true)}
      </>
    );
  };

  /* ---------------- 편집 : 성과평가표 ---------------- */
  const evalEditor = (d: SafetyPolicyData) => (
    <>
      <div className="sp-field-row sp-field-row-2">
        <div className="sp-field">
          <label>평가기간</label>
          <input
            type="text"
            value={d.evalTerm}
            onChange={e => setField('evalTerm', e.target.value)}
            placeholder="예) 2026년 (2026.01.01 ~ 2026.12.31)"
          />
        </div>
        <div className="sp-field">
          <label>월별 실적 입력 안내</label>
          <p className="sp-hint sp-hint-box">
            항목별로 실시한 달을 체크하세요. 체크한 달 수가 서식의 ○ 표시와 하단 월별 집계에 그대로
            반영됩니다.
          </p>
        </div>
      </div>

      <div className="sp-table-scroll">
        <table className="sp-table sp-table-edit sp-table-eval-edit">
          <thead>
            <tr>
              <th className="sp-col-no">연번</th>
              <th>평가항목</th>
              <th>성과지표</th>
              <th>측정방법</th>
              <th className="sp-col-weight">배점</th>
              <th className="sp-col-months">월별 실적 (1 ~ 12월)</th>
              <th className="sp-col-weight">
                획득
                <br />
                점수
              </th>
              <th className="sp-col-note">비고</th>
              <th className="sp-col-act">관리</th>
            </tr>
          </thead>
          <tbody>
            {d.evalItems.map((item, index) => (
              <tr key={item.id}>
                <td className="sp-td-num">{index + 1}</td>
                <td>
                  <input
                    className="sp-cell-input"
                    type="text"
                    value={item.item}
                    onChange={e => updateEvalItem(index, { item: e.target.value })}
                    placeholder="평가항목"
                  />
                </td>
                <td>
                  <input
                    className="sp-cell-input"
                    type="text"
                    value={item.indicator}
                    onChange={e => updateEvalItem(index, { indicator: e.target.value })}
                    placeholder="성과지표"
                  />
                </td>
                <td>
                  <input
                    className="sp-cell-input"
                    type="text"
                    value={item.method}
                    onChange={e => updateEvalItem(index, { method: e.target.value })}
                    placeholder="측정방법"
                  />
                </td>
                <td>
                  <input
                    className="sp-cell-num"
                    type="number"
                    min={0}
                    value={item.weight}
                    onChange={e => updateEvalItem(index, { weight: Number(e.target.value) || 0 })}
                  />
                </td>
                <td>
                  <div className="sp-months">
                    {item.months.map((checked, monthIndex) => (
                      <label
                        key={monthIndex}
                        className={`sp-month-chip${checked ? ' is-on' : ''}`}
                        title={`${POLICY_MONTHS[monthIndex]} 실시`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleEvalMonth(index, monthIndex)}
                        />
                        <span>{monthIndex + 1}</span>
                      </label>
                    ))}
                  </div>
                  <div className="sp-months-foot">
                    <span className="sp-months-count">{checkedMonthCount(item)}/12 개월</span>
                    <button
                      type="button"
                      className="sp-months-all"
                      onClick={() => toggleAllMonths(index, true)}
                    >
                      전체 선택
                    </button>
                    <button
                      type="button"
                      className="sp-months-all"
                      onClick={() => toggleAllMonths(index, false)}
                    >
                      해제
                    </button>
                  </div>
                </td>
                <td>
                  <input
                    className="sp-cell-num"
                    type="number"
                    min={0}
                    value={item.score}
                    onChange={e => updateEvalItem(index, { score: Number(e.target.value) || 0 })}
                  />
                </td>
                <td>
                  <input
                    className="sp-cell-input"
                    type="text"
                    value={item.note}
                    onChange={e => updateEvalItem(index, { note: e.target.value })}
                    placeholder="비고"
                  />
                </td>
                <td>
                  <div className="sp-row-actions">
                    <button
                      type="button"
                      className="sp-row-btn sm"
                      onClick={() => moveEvalItem(index, -1)}
                      disabled={index === 0}
                      title="위로"
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      className="sp-row-btn sm"
                      onClick={() => moveEvalItem(index, 1)}
                      disabled={index === d.evalItems.length - 1}
                      title="아래로"
                    >
                      ↓
                    </button>
                    <button
                      type="button"
                      className="sp-row-btn sm danger"
                      onClick={() => removeEvalItem(index)}
                      title="삭제"
                    >
                      ×
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td className="sp-td-center" colSpan={4}>
                합 계
              </td>
              <td className="sp-td-center">{sumEvalWeight(d.evalItems)}</td>
              <td>
                <div className="sp-months sp-months-total">
                  {POLICY_MONTHS.map((month, monthIndex) => (
                    <span key={month} className="sp-month-total">
                      {monthCheckCount(d.evalItems, monthIndex)}
                    </span>
                  ))}
                </div>
              </td>
              <td className="sp-td-center">{sumEvalScore(d.evalItems)}</td>
              <td className="sp-td-center">{evalRate(d.evalItems)}%</td>
              <td className="sp-td-center">-</td>
            </tr>
          </tfoot>
        </table>
      </div>

      <button type="button" className="sp-add-plan" onClick={addEvalItem}>
        ＋ 평가항목 행 추가
      </button>

      <div className="sp-field sp-field-note">
        <label>종합의견</label>
        <textarea
          rows={3}
          value={d.evalNote}
          onChange={e => setField('evalNote', e.target.value)}
          placeholder="예) 전 항목 목표를 달성하였으며, 개인안전장구 착용률 향상을 위해 지속 지도 예정"
        />
      </div>

      {signEditor(d)}
    </>
  );

  const editor = (d: SafetyPolicyData) => {
    if (docKind === 'plan') return planEditor(d);
    if (docKind === 'eval') return evalEditor(d);
    return policyEditor(d);
  };

  /* ---------------- 게시판 화면 ---------------- */
  const openPost = (post: SiteSafetyPolicyBoardPost) => {
    setViewPost(post);
    setView('board');
    window.setTimeout(() => {
      boardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 40);
  };

  const boardPanel = () => (
    <div className="sp-board" ref={boardRef}>
      <div className="sp-board-head">
        <div className="sp-board-head-text">
          <strong>{docLabel} 게시판</strong>
          <span>
            작성한 문서와 올린 자료를 게시글로 보관합니다. 등록 게시글 {boardPosts.length}건
          </span>
        </div>
        <button
          type="button"
          className="btn btn-primary btn-sm sp-board-write"
          onClick={startWrite}
        >
          ＋ {docLabel} 작성
        </button>
      </div>

      <div className="sp-board-form">
        <div className="sp-board-field">
          <label>제목</label>
          <input
            type="text"
            value={boardTitle}
            onChange={e => setBoardTitle(e.target.value)}
            placeholder="예) 2026년 상반기 성과평가표 (서명본)"
          />
        </div>
        <div className="sp-board-field sp-board-field-file">
          <label>파일 선택</label>
          <div className="sp-board-picker">
            <label className={`sp-board-file${boardUploading ? ' is-busy' : ''}`}>
              {boardFile ? '파일 변경' : '＋ 파일 선택'}
              <input
                ref={boardFileRef}
                type="file"
                disabled={boardUploading}
                onChange={e => {
                  setBoardFile(e.target.files && e.target.files[0] ? e.target.files[0] : null);
                }}
              />
            </label>
            <span className={`sp-board-filename${boardFile ? ' is-on' : ''}`}>
              {boardFile
                ? `${boardFile.name} (${formatFileSize(boardFile.size)})`
                : '선택된 파일 없음'}
            </span>
          </div>
        </div>
        <button
          type="button"
          className="btn btn-primary btn-sm sp-board-submit"
          onClick={() => void handleBoardUpload()}
          disabled={boardUploading || !boardFile}
        >
          {boardUploading ? '올리는 중…' : '올리기'}
        </button>
      </div>

      <p className="sp-hint sp-board-hint">
        PDF · 한글 · 워드 · 엑셀 · 이미지 등 50MB 이하 파일을 올릴 수 있습니다. 파일은 이
        브라우저(IndexedDB)에 저장됩니다.
      </p>

      {boardPosts.length === 0 ? (
        <div className="sp-board-empty">
          <strong>등록된 게시글이 없습니다.</strong>
          <span>
            위의 <b>＋ {docLabel} 작성</b> 버튼으로 문서를 작성하면 이 게시판에 게시글로 등록됩니다.
          </span>
        </div>
      ) : (
        <ul className="sp-board-list">
          {boardPosts.map(post => {
            const isDoc = post.kind === 'doc';
            const meta = isDoc ? null : getFileMeta(post.fileName);
            const open = viewPost?.id === post.id;
            return (
              <li
                key={post.id}
                className={`sp-board-item${open ? ' is-open' : ''}${
                  highlightId === post.id ? ' is-new' : ''
                }`}
              >
                <span
                  className={`sp-board-badge${isDoc ? ' is-doc' : ''}`}
                  style={meta ? { color: meta.color } : undefined}
                >
                  {isDoc ? '문서' : meta?.label}
                </span>
                <div className="sp-board-item-body">
                  <strong className="sp-board-item-title">{post.title}</strong>
                  <span className="sp-board-item-meta">
                    {isDoc
                      ? `직접 작성 · ${post.author} · ${formatBoardDate(post.createdAt)}${
                          post.updatedAt
                            ? ` · ${formatBoardDate(post.updatedAt)} 수정`
                            : ''
                        }`
                      : `${post.fileName} · ${formatFileSize(post.size)} · ${post.author} · ${formatBoardDate(
                          post.createdAt,
                        )}`}
                  </span>
                </div>
                <div className="sp-board-item-actions">
                  {isDoc ? (
                    <>
                      <button
                        type="button"
                        className="sp-board-btn"
                        onClick={() => (open ? setViewPost(null) : openPost(post))}
                      >
                        {open ? '접기' : '보기'}
                      </button>
                      {canManage && (
                        <button
                          type="button"
                          className="sp-board-btn is-edit"
                          onClick={() => startEdit(post)}
                          title="작성한 문서를 다시 열어 내용을 고칩니다"
                        >
                          수정
                        </button>
                      )}
                    </>
                  ) : (
                    <button
                      type="button"
                      className="sp-board-btn"
                      onClick={() => void handleBoardDownload(post)}
                    >
                      내려받기
                    </button>
                  )}
                  {canManage && (
                    <button
                      type="button"
                      className="sp-board-btn danger"
                      onClick={() => void handleBoardRemove(post)}
                    >
                      삭제
                    </button>
                  )}
                </div>
                {open && post.content && (
                  <div className="sp-post">
                    <div className="sp-post-head">
                      <div className="sp-post-head-text">
                        <strong>{docLabel} 게시글</strong>
                        <span>
                          {post.content.signerTitle || '현장소장'} {post.content.signerName || ''} ·{' '}
                          {formatPolicyDate(post.content.declaredAt)} 작성
                        </span>
                      </div>
                      <div className="sp-post-head-actions">
                        {canManage && (
                          <button
                            type="button"
                            className="sp-board-btn is-edit"
                            onClick={() => startEdit(post)}
                            title="이 문서를 다시 열어 내용을 고칩니다"
                          >
                            수정
                          </button>
                        )}
                        <button type="button" className="sp-board-btn" onClick={handlePostPrint}>
                          인쇄 / PDF 저장
                        </button>
                      </div>
                    </div>
                    <div className="sp-post-sheet">
                      {sheet(postToDoc(post, policy), postSealUrl, 'post')}
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );

  /* ---------------- 렌더 ---------------- */
  return (
    <div className={`sp-wrap${printPost ? ' is-print-post' : ''}`}>
      {/* 툴바 (인쇄 시 숨김) */}
      <div className="sp-toolbar">
        <div className="sp-toolbar-info">
          <strong>현장소장 안전보건 경영방침</strong>
          <span className="sp-toolbar-sub">
            {writing
              ? editingPostId
                ? `${withObjectParticle(docLabel)} 수정하고 있습니다. 저장하면 게시글이 새로 추가되지 않고 그 게시글이 갱신됩니다.`
                : `${withObjectParticle(docLabel)} 작성하고 있습니다. 작성을 마치면 게시글로 등록됩니다.`
              : '문서를 작성하면 게시판에 게시글로 등록되고, 게시글에서 A4 · A3로 출력할 수 있습니다.'}
          </span>
        </div>
        <div className="sp-toolbar-actions">
          {!writing ? (
            <>
              <button className="btn btn-secondary btn-sm" onClick={startWrite}>
                ＋ {docLabel} 작성
              </button>
              <button className="btn btn-primary btn-sm" onClick={handlePrint}>
                인쇄 / PDF 저장
              </button>
            </>
          ) : (
            <>
              <button className="btn btn-secondary btn-sm" onClick={cancelWrite}>
                취소
              </button>
              <button className="btn btn-primary btn-sm" onClick={submitWrite}>
                {editingPostId ? '수정 완료 · 게시글 저장' : '작성 완료 · 게시글로 등록'}
              </button>
            </>
          )}
        </div>
      </div>

      {/* 문서 선택 + 용지 선택 (인쇄 시 숨김) */}
      <div className="sp-docbar">
        <div className="sp-docs" role="tablist" aria-label="경영방침 문서 선택">
          {DOC_TABS.map(tab => (
            <button
              key={tab.kind}
              type="button"
              role="tab"
              aria-selected={docKind === tab.kind}
              className={`sp-doc-tab${docKind === tab.kind ? ' is-active' : ''}`}
              onClick={() => {
                if (writing) return;
                setDocKind(tab.kind);
                setViewPost(null);
                setHighlightId('');
                setError('');
              }}
              disabled={writing}
              title={writing ? '작성을 마친 뒤 문서를 바꿀 수 있습니다.' : undefined}
            >
              <span className="sp-doc-tab-label">{tab.label}</span>
              <span className="sp-doc-tab-desc">{tab.desc}</span>
            </button>
          ))}
        </div>

        <div className="sp-docbar-right">
          {/* 게시글 / 회사 서식 전환 */}
          <div className="sp-viewtabs" role="tablist" aria-label="보기 방식">
            <button
              type="button"
              role="tab"
              aria-selected={view === 'board'}
              className={`sp-viewtab${view === 'board' ? ' is-active' : ''}`}
              onClick={() => {
                setView('board');
                cancelWrite();
              }}
            >
              게시글
              {boardPosts.length > 0 && (
                <span className="sp-viewtab-count">{boardPosts.length}</span>
              )}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={view === 'doc'}
              className={`sp-viewtab${view === 'doc' ? ' is-active' : ''}`}
              onClick={() => {
                setView('doc');
                setViewPost(null);
              }}
            >
              서식
            </button>
          </div>

          {view === 'doc' && !writing && (
            <div className="sp-paper">
              <span className="sp-paper-label">출력 용지</span>
              <div className="sp-paper-group">
                {(['A4', 'A3'] as PolicyPaper[]).map(size => (
                  <button
                    key={size}
                    type="button"
                    className={`sp-paper-btn${paper === size ? ' is-active' : ''}`}
                    onClick={() => changePaper(size)}
                    aria-pressed={paper === size}
                  >
                    {size}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {error && <div className="sp-error">{error}</div>}

      {writing && draft ? (
        <div className="sp-editor">
          <div className="sp-write-head">
            <div className="sp-write-head-text">
              <strong>{editingPostId ? `${docLabel} 수정` : `${docLabel} 작성`}</strong>
              <span>
                {editingPostId
                  ? '저장하면 기존 게시글이 갱신됩니다. (새 게시글이 추가되지 않습니다)'
                  : '작성을 마치면 게시글로 등록되어 게시판에서 다시 열어 볼 수 있습니다.'}
              </span>
            </div>
            <div className="sp-write-title">
              <label htmlFor="sp-post-title">게시글 제목</label>
              <input
                id="sp-post-title"
                type="text"
                value={postTitle}
                onChange={e => setPostTitle(e.target.value)}
                placeholder={defaultPostTitle(docKind)}
              />
            </div>
          </div>
          {editor(draft)}
        </div>
      ) : view === 'board' ? (
        boardPanel()
      ) : (
        sheet(policy, sealUrl)
      )}

      {writing && (
        <div className="sp-editor-foot">
          <button className="btn btn-secondary btn-sm" onClick={cancelWrite}>
            취소
          </button>
          <button className="btn btn-primary btn-sm" onClick={submitWrite}>
            {editingPostId ? '수정 완료 · 게시글 저장' : '작성 완료 · 게시글로 등록'}
          </button>
        </div>
      )}
    </div>
  );
};

export default SiteSafetyPolicy;
