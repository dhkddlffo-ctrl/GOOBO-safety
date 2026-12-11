import React, { useState, useEffect } from 'react';
import {
  getSuggestions,
  getWorkStops,
  updateSuggestion,
  updateWorkStop,
  deleteSuggestion,
  deleteWorkStop,
  clearAllSuggestions,
  clearAllWorkStops,
  formatDate,
  getSites,
  addSite,
  updateSite,
  deleteSite,
  generateSiteId,
  getCompletedSites,
  moveSiteToCompleted,
  restoreSiteFromCompleted,
  deleteCompletedSite,
  getAccidentCases,
  updateAccidentCase,
  deleteAccidentCase,
  saveAccidentCase,
} from '../utils/storage';
import { createSampleAccidentCase, SAMPLE_ACCIDENT_ID } from '../data/sampleAccidentCase';
import { Suggestion, WorkStopRequest, Site, AccidentCase } from '../types';
import {
  collectIssues,
  summarizeAllSites,
  SOON_DAYS,
  TRAINING_RULE,
  TRAINING_ROLES,
  type StaffIssue,
  type SiteComplianceSummary,
} from '../utils/staffCompliance';
import {
  downloadBackup,
  parseBackup,
  applyBackup,
  buildBackupFileName,
  summarizeBackup,
  formatBytes,
  formatBackupDate,
  BACKUP_DATA_KEYS,
  BACKUP_GROUPS,
  FILE_SOURCES,
  type BackupPayload,
  type BackupSummary,
  type RestoreMode,
} from '../utils/backupStorage';
import {
  pushSiteCreate,
  pushSiteDelete,
  pushSiteStatus,
  pushSiteUpdate,
  syncSitesFromServer,
} from '../utils/serverSync';
import {
  fetchServerAudit,
  getServerAccountsMirror,
  pushAccountCreate,
  pushAccountDelete,
  pushAccountPassword,
  pushAccountUpdate,
  syncAccountsFromServer,
} from '../utils/adminServerSync';
import { isServerMode } from '../utils/apiClient';
import './AdminPage.css';
import AccidentReport from '../components/AccidentReport';
import DiseaseOpinionReport from '../components/DiseaseOpinionReport';
import AccidentRegistry from '../components/AccidentRegistry';
import AccidentReviewDialog from '../components/AccidentReviewDialog';
import AccidentTrend from '../components/AccidentTrend';
import AccidentReviewReport from '../components/AccidentReviewReport';
import { getCaseKind } from '../utils/diseaseOpinion';
import { formatDateKo, formatTenure } from '../utils/accidentReport';
import {
  changePassword,
  createAccount,
  deleteAccount,
  getAccounts,
  roleLabel,
  updateAccount,
  type Account,
  type AccountRole,
} from '../utils/accountsStorage';
import {
  auditActionLabel,
  auditActionTone,
  auditAreas,
  clearAuditLogs,
  countAuditLogs,
  downloadAuditCsv,
  filterAuditLogs,
  formatAuditTime,
  type AuditAction,
  type AuditLog,
} from '../utils/auditStorage';
import { canManageAccounts, currentRole, getSession } from '../utils/auth';
import {
  applySiteMigration,
  planSiteMigration,
  type SiteMigrationPlan,
} from '../utils/siteMigration';
import {
  exportEverythingAsZip,
  zipExportSupported,
  type ExportProgress,
} from '../utils/zipExportBundle';

type AdminTab =
  | 'workstops'
  | 'suggestions'
  | 'accidents'
  | 'registry'
  | 'trend'
  | 'staff'
  | 'sites'
  | 'completed'
  | 'accounts'
  | 'audit'
  | 'backup';

interface AdminPageProps {
  /** 현장 상세로 바로 이동할 수 있도록 siteId/tab 까지 받습니다. */
  onNavigate: (page: string, siteId?: number, tab?: string) => void;
  isLoggedIn: boolean;
}

interface CompletionModalData {
  type: 'suggestion' | 'workstop';
  id: string;
  response: string;
  images: string[];
}

const AdminPage: React.FC<AdminPageProps> = ({ onNavigate, isLoggedIn }) => {
  const [activeTab, setActiveTab] = useState<AdminTab>('workstops');
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [workStops, setWorkStops] = useState<WorkStopRequest[]>([]);
  const [sites, setSites] = useState<Site[]>([]);
  const [completedSites, setCompletedSites] = useState<Site[]>([]);
  /* 현장 목록 일회성 정비 (10곳 → 16곳) */
  const [siteMigration, setSiteMigration] = useState<SiteMigrationPlan | null>(null);
  const [siteMigrationOpen, setSiteMigrationOpen] = useState(false);
  const [siteMigrationNotice, setSiteMigrationNotice] = useState('');
  const [accidentCases, setAccidentCases] = useState<AccidentCase[]>([]);
  /* 사고보고서 출력 대상 */
  const [reportCase, setReportCase] = useState<AccidentCase | null>(null);
  /* 경향분석 · 경영자 검토 입력 대상 */
  const [reviewCase, setReviewCase] = useState<AccidentCase | null>(null);
  /* 경영자검토 보고서(A4) 대상 — 기간으로 걸러진 목록과 기간 표기 */
  const [reviewReport, setReviewReport] = useState<{
    cases: AccidentCase[];
    periodLabel: string;
  } | null>(null);
  const [showCompletionModal, setShowCompletionModal] = useState(false);
  const [showSiteModal, setShowSiteModal] = useState(false);
  const [editingSite, setEditingSite] = useState<Site | null>(null);
  const [siteFormData, setSiteFormData] = useState({
    name: '',
    location: '',
    status: 'active' as 'active' | 'inactive' | 'completed',
  });
  const [completionData, setCompletionData] = useState<CompletionModalData>({
    type: 'suggestion',
    id: '',
    response: '',
    images: [],
  });
  const [uploading, setUploading] = useState(false);
  const [selectedSiteIds, setSelectedSiteIds] = useState<number[]>([]);
  /* 안전인력 직무교육·선임 점검 */
  const [staffIssues, setStaffIssues] = useState<StaffIssue[]>([]);
  const [siteSummaries, setSiteSummaries] = useState<SiteComplianceSummary[]>([]);
  /* 전체 데이터 백업 / 복원 */
  const [backupIncludeFiles, setBackupIncludeFiles] = useState(true);
  const [backupBusy, setBackupBusy] = useState(false);
  const [backupMessage, setBackupMessage] = useState('');
  const [backupError, setBackupError] = useState('');
  const [restoreMode, setRestoreMode] = useState<RestoreMode>('merge');
  /* 전체 내보내기(ZIP) — 설계서 §14.3 탈출 경로 */
  const [zipBusy, setZipBusy] = useState(false);
  const [zipProgress, setZipProgress] = useState<ExportProgress | null>(null);
  const [zipMessage, setZipMessage] = useState('');
  const [zipError, setZipError] = useState('');
  const [pendingRestore, setPendingRestore] = useState<{
    fileName: string;
    payload: BackupPayload;
    summary: BackupSummary;
  } | null>(null);

  /* ---------------- 계정 관리 ---------------- */
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [accountNotice, setAccountNotice] = useState('');
  const [accountError, setAccountError] = useState('');
  const [newAccount, setNewAccount] = useState<{
    username: string;
    name: string;
    role: AccountRole;
    password: string;
  }>({ username: '', name: '', role: 'manager', password: '' });
  const [pwdTarget, setPwdTarget] = useState<Account | null>(null);
  const [pwdValue, setPwdValue] = useState('');
  const [accountBusy, setAccountBusy] = useState(false);

  /* ---------------- 감사 로그 ---------------- */
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [auditTotal, setAuditTotal] = useState(0);
  const [auditAction, setAuditAction] = useState<AuditAction | ''>('');
  const [auditArea, setAuditArea] = useState('');
  const [auditQuery, setAuditQuery] = useState('');
  const [auditNotice, setAuditNotice] = useState('');

  const isOwner = canManageAccounts();
  const myRole = currentRole();
  const mySession = getSession();

  useEffect(() => {
    loadData();
  }, []);

  /* 계정 · 감사 로그는 해당 탭을 열 때 새로 읽습니다.
     서버 모드에서는 서버(D1) 기준으로 읽습니다 — 로컬 사본은 화면용일 뿐입니다. */
  useEffect(() => {
    if (activeTab !== 'accounts') return;
    setAccountNotice('');
    setAccountError('');
    if (isServerMode()) {
      void syncAccountsFromServer().then(res => {
        if (res.ok) {
          setAccounts(getServerAccountsMirror());
        } else {
          /* 서버에서 못 받아도 마지막 사본이 있으면 보여줍니다. */
          setAccounts(getServerAccountsMirror());
          setAccountError(res.message ?? '');
        }
      });
      return;
    }
    setAccounts(getAccounts());
  }, [activeTab]);

  useEffect(() => {
    if (activeTab !== 'audit') return;
    if (isServerMode()) {
      void fetchServerAudit({
        action: auditAction || undefined,
        area: auditArea || undefined,
        query: auditQuery,
        limit: 500,
      }).then(logs => {
        if (logs) {
          setAuditLogs(logs);
          setAuditTotal(logs.length);
        } else {
          setAuditLogs([]);
          setAuditTotal(0);
        }
      });
      return;
    }
    setAuditLogs(
      filterAuditLogs({
        action: auditAction || undefined,
        area: auditArea || undefined,
        query: auditQuery,
        limit: 500,
      }),
    );
    setAuditTotal(countAuditLogs());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, auditAction, auditArea, auditQuery]);

  const loadData = () => {
    setSuggestions(getSuggestions());
    setWorkStops(getWorkStops());
    setSites(getSites());
    setCompletedSites(getCompletedSites());
    setAccidentCases(getAccidentCases());
    setStaffIssues(collectIssues());
    setSiteSummaries(summarizeAllSites());
    /* 서버 모드의 감사 로그 건수는 감사 로그 탭을 열 때 서버에서 받아옵니다. */
    if (!isServerMode()) setAuditTotal(countAuditLogs());
    /* 현장 목록이 표준 16곳과 다른지 확인 (저장은 하지 않음) */
    setSiteMigration(planSiteMigration(false));
  };

  /* ---------------- 현장 목록 일회성 정비 ---------------- */
  const openSiteMigration = () => {
    /* 열 때마다 최신 상태로 계산합니다. */
    setSiteMigration(planSiteMigration(false));
    setSiteMigrationNotice('');
    setSiteMigrationOpen(true);
  };

  const handleApplySiteMigration = (includeRename: boolean) => {
    const plan = planSiteMigration(includeRename);
    if (plan.changes.length === 0) {
      setSiteMigrationNotice('정비할 항목이 없습니다.');
      setSiteMigration(plan);
      return;
    }
    const { applied } = applySiteMigration(plan);
    loadData();
    setSiteMigrationOpen(false);
    setSiteMigrationNotice(
      `현장 목록을 정비했습니다. (${applied}건 반영 · 운영 ${plan.after.active}곳 / 준공 ${plan.after.completed}곳)`,
    );
  };

  /* ---------------- 계정 관리 ----------------
     서버 모드에서는 계정의 **실체가 D1** 입니다. 화면 목록은 서버에서 받아 그립니다.
     로컬 모드는 지금까지와 완전히 같습니다. */
  const clearAccountNotice = () => {
    setAccountNotice('');
    setAccountError('');
  };

  /** 서버에서 계정 목록을 다시 받아 화면에 반영합니다. */
  const reloadAccounts = async (): Promise<void> => {
    if (!isServerMode()) {
      setAccounts(getAccounts());
      return;
    }
    const res = await syncAccountsFromServer();
    setAccounts(getServerAccountsMirror());
    if (!res.ok && res.message) setAccountError(res.message);
  };

  const handleCreateAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (accountBusy) return;
    clearAccountNotice();
    setAccountBusy(true);
    try {
      const error = isServerMode()
        ? await pushAccountCreate(newAccount)
        : await createAccount(newAccount);
      if (error) {
        setAccountError(error);
        return;
      }
      await reloadAccounts();
      setAccountNotice(
        `'${newAccount.name}(${newAccount.username.trim()})' 계정을 추가했습니다. 본인에게 아이디와 비밀번호를 전달하세요.`,
      );
      setNewAccount({ username: '', name: '', role: 'manager', password: '' });
    } finally {
      setAccountBusy(false);
    }
  };

  const handleToggleDisabled = async (account: Account) => {
    clearAccountNotice();
    const patch = { disabled: !account.disabled };
    const error = isServerMode()
      ? await pushAccountUpdate(account.id, patch)
      : updateAccount(account.id, patch);
    if (error) {
      setAccountError(error);
      return;
    }
    await reloadAccounts();
    setAccountNotice(
      `${account.name} 계정을 ${account.disabled ? '다시 사용' : '사용 중지'}했습니다.`,
    );
  };

  const handleRoleChange = async (account: Account, role: AccountRole) => {
    clearAccountNotice();
    const error = isServerMode()
      ? await pushAccountUpdate(account.id, { role })
      : updateAccount(account.id, { role });
    if (error) {
      setAccountError(error);
      return;
    }
    await reloadAccounts();
    setAccountNotice(`${account.name} 계정의 권한을 ${roleLabel(role)}(으)로 바꿨습니다.`);
  };

  const handleRenameAccount = async (account: Account) => {
    const name = window.prompt('성명을 입력하세요. (문서 작성자로 기록됩니다)', account.name);
    if (name === null) return;
    clearAccountNotice();
    const error = isServerMode()
      ? await pushAccountUpdate(account.id, { name })
      : updateAccount(account.id, { name });
    if (error) {
      setAccountError(error);
      return;
    }
    await reloadAccounts();
    setAccountNotice(`${account.name} 계정의 성명을 '${name.trim()}' 로 바꿨습니다.`);
  };

  const handlePasswordSave = async () => {
    if (!pwdTarget || accountBusy) return;
    clearAccountNotice();
    setAccountBusy(true);
    try {
      const error = isServerMode()
        ? await pushAccountPassword(pwdTarget.id, pwdValue)
        : await changePassword(pwdTarget.id, pwdValue);
      if (error) {
        setAccountError(error);
        return;
      }
      await reloadAccounts();
      setAccountNotice(`${pwdTarget.name} 계정의 비밀번호를 바꿨습니다.`);
      setPwdTarget(null);
      setPwdValue('');
    } finally {
      setAccountBusy(false);
    }
  };

  const handleDeleteAccount = async (account: Account) => {
    if (!window.confirm(`'${account.name}(${account.username})' 계정을 삭제할까요?\n이 계정으로 남긴 감사 기록은 그대로 보관됩니다.`)) {
      return;
    }
    clearAccountNotice();
    const error = isServerMode()
      ? await pushAccountDelete(account.id)
      : deleteAccount(account.id);
    if (error) {
      setAccountError(error);
      return;
    }
    await reloadAccounts();
    setAccountNotice(`${account.name} 계정을 삭제했습니다.`);
  };

  /* ---------------- 감사 로그 ----------------
     서버 모드: 서버가 필터·정렬을 처리합니다(전체 기간에서 걸러짐).
     로컬 모드: 브라우저에 쌓인 기록을 그대로 씁니다. */
  const refreshAudit = async (): Promise<void> => {
    if (isServerMode()) {
      const logs = await fetchServerAudit({
        action: auditAction || undefined,
        area: auditArea || undefined,
        query: auditQuery,
        limit: 500,
      });
      setAuditLogs(logs ?? []);
      setAuditTotal(logs ? logs.length : 0);
      return;
    }
    setAuditLogs(
      filterAuditLogs({
        action: auditAction || undefined,
        area: auditArea || undefined,
        query: auditQuery,
        limit: 500,
      }),
    );
    setAuditTotal(countAuditLogs());
  };

  const handleAuditCsv = () => {
    if (auditLogs.length === 0) return;
    const name = downloadAuditCsv(auditLogs);
    setAuditNotice(`${name} 파일을 저장했습니다. (${auditLogs.length}건)`);
  };

  const handleClearAudit = async () => {
    /* 서버 감사 로그는 append-only 입니다 — 삭제 API 를 두지 않았습니다.
       증빙 기록이라 지우지 않는 것이 설계 의도입니다. */
    if (isServerMode()) {
      setAuditNotice('서버에 보관된 감사 로그는 삭제할 수 없습니다. 필요하면 CSV로 내려받아 보관하세요.');
      return;
    }
    if (
      !window.confirm(
        '감사 로그를 모두 삭제할까요?\n\n증빙 목적의 기록이므로, 먼저 CSV로 내려받아 보관하시기 바랍니다. 삭제 후에는 되돌릴 수 없습니다.',
      )
    ) {
      return;
    }
    clearAuditLogs();
    refreshAudit();
    setAuditNotice('감사 로그를 모두 삭제했습니다.');
  };

  /* ---------------- 전체 데이터 백업 / 복원 ---------------- */
  const clearBackupNotice = () => {
    setBackupMessage('');
    setBackupError('');
  };

  const handleBackupDownload = async () => {
    if (backupBusy) return;
    clearBackupNotice();
    setBackupBusy(true);
    try {
      const { payload, failedSources } = await downloadBackup(backupIncludeFiles);
      const s = summarizeBackup(payload);
      const filePart = payload.includeFiles
        ? `, 첨부파일 ${s.fileCount}개 ${formatBytes(s.fileBytes)}`
        : '';
      const failedPart =
        failedSources.length > 0
          ? `\n⚠️ 다음 저장소는 읽지 못해 빠졌습니다: ${failedSources.join(', ')}`
          : '';
      setBackupMessage(
        `${buildBackupFileName()} 파일을 저장했습니다. ` +
          `(데이터 ${s.counts.length}종${filePart})` +
          failedPart,
      );
    } catch (err) {
      setBackupError(err instanceof Error ? err.message : '백업 파일을 만들지 못했습니다.');
    } finally {
      setBackupBusy(false);
    }
  };

  const handleZipExport = async () => {
    if (zipBusy) return;
    setZipMessage('');
    setZipError('');
    /* 설계서 §14.3 — 서버에 남기지 않고 브라우저에서 만들어 사용자가 보관합니다.
       owner 만 실행할 수 있습니다. */
    if (!canManageAccounts()) {
      setZipError('전체 내보내기는 최고관리자만 실행할 수 있습니다.');
      return;
    }
    setZipBusy(true);
    setZipProgress({ phase: 'collect', done: 0, total: 1, message: '준비 중…' });
    try {
      const result = await exportEverythingAsZip(setZipProgress);
      const failed = result.failedSources.length
        ? ` ⚠️ 읽지 못한 저장소: ${result.failedSources.join(', ')}`
        : '';
      setZipMessage(
        `${result.fileName} 을 저장했습니다. ` +
          `(첨부 ${result.fileCount}건 · 데이터 ${result.dataKeys}종 · ${formatBytes(result.bytes)})` +
          failed +
          ' 서버에는 남지 않으니 이 파일을 직접 보관하세요.',
      );
    } catch (err) {
      setZipError(err instanceof Error ? err.message : '전체 내보내기에 실패했습니다.');
    } finally {
      setZipBusy(false);
      setZipProgress(null);
    }
  };

  const handleBackupFilePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    // 같은 파일을 다시 선택해도 동작하도록 값을 비웁니다.
    e.target.value = '';
    if (!file) return;

    clearBackupNotice();
    try {
      const text = await file.text();
      const { payload, summary } = parseBackup(text);
      setPendingRestore({ fileName: file.name, payload, summary });
    } catch (err) {
      setPendingRestore(null);
      setBackupError(err instanceof Error ? err.message : '백업 파일을 확인하지 못했습니다.');
    }
  };

  const confirmRestore = async () => {
    if (!pendingRestore || backupBusy) return;
    clearBackupNotice();
    setBackupBusy(true);
    try {
      const result = await applyBackup(pendingRestore.payload, restoreMode);
      setPendingRestore(null);
      loadData();
      const parts = [`데이터 ${result.appliedKeys}종`];
      if (result.removedKeys > 0) parts.push(`빈 항목 ${result.removedKeys}종 정리`);
      if (result.restoredFiles > 0) parts.push(`첨부파일 ${result.restoredFiles}개`);
      if (result.skipped > 0) parts.push(`중복 ${result.skipped}건 제외`);
      setBackupMessage(
        `복원을 완료했습니다. (${parts.join(', ')})` +
          (result.failedFiles > 0
            ? ` ⚠️ 첨부 ${result.failedFiles}개는 복원하지 못했습니다.`
            : '') +
          ' 화면을 새로고침하면 전체에 반영됩니다.',
      );
    } catch (err) {
      setBackupError(err instanceof Error ? err.message : '복원에 실패했습니다.');
    } finally {
      setBackupBusy(false);
    }
  };

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    if (completionData.images.length + files.length > 5) {
      alert('최대 5개의 이미지만 첨부할 수 있습니다.');
      return;
    }

    setUploading(true);

    const newImages: string[] = [];

    for (let i = 0; i < files.length; i++) {
      const file = files[i];

      if (file.size > 5 * 1024 * 1024) {
        alert(`${file.name}은(는) 5MB를 초과합니다.`);
        continue;
      }

      if (!file.type.startsWith('image/')) {
        alert(`${file.name}은(는) 이미지 파일이 아닙니다.`);
        continue;
      }

      try {
        const base64 = await fileToBase64(file);
        newImages.push(base64);
      } catch (error) {
        console.error('이미지 변환 실패:', error);
        alert(`${file.name} 업로드에 실패했습니다.`);
      }
    }

    setCompletionData(prev => ({
      ...prev,
      images: [...prev.images, ...newImages],
    }));
    setUploading(false);

    e.target.value = '';
  };

  const fileToBase64 = (file: File): Promise<string> => {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as string);
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
  };

  const removeImage = (index: number) => {
    setCompletionData(prev => ({
      ...prev,
      images: prev.images.filter((_, i) => i !== index),
    }));
  };

  const openCompletionModal = (type: 'suggestion' | 'workstop', id: string) => {
    setCompletionData({
      type,
      id,
      response: '',
      images: [],
    });
    setShowCompletionModal(true);
  };

  const closeCompletionModal = () => {
    setShowCompletionModal(false);
    setCompletionData({
      type: 'suggestion',
      id: '',
      response: '',
      images: [],
    });
  };

  const handleCompletion = () => {
    if (!completionData.response.trim()) {
      alert('조치 내용을 입력해주세요.');
      return;
    }

    const now = new Date().toISOString();

    if (completionData.type === 'suggestion') {
      updateSuggestion(completionData.id, {
        status: '완료',
        response: completionData.response,
        respondedAt: now,
        responseImages: completionData.images.length > 0 ? completionData.images : undefined,
      });
    } else {
      updateWorkStop(completionData.id, {
        status: '작업재개',
        resumedAt: now,
        remarks: completionData.response,
        resumeImages: completionData.images.length > 0 ? completionData.images : undefined,
      });
    }

    loadData();
    closeCompletionModal();
    alert('처리가 완료되었습니다.');
  };

  const handleDelete = (
    type: 'suggestion' | 'workstop' | 'accident',
    id: string,
    title: string,
  ) => {
    const confirmMessage = `정말로 삭제하시겠습니까?\n\n"${title}"\n\n이 작업은 취소할 수 없습니다.`;

    if (window.confirm(confirmMessage)) {
      if (type === 'suggestion') {
        deleteSuggestion(id);
      } else if (type === 'workstop') {
        deleteWorkStop(id);
      } else {
        deleteAccidentCase(id);
      }
      loadData();
      alert('삭제되었습니다.');
    }
  };

  const handleAccidentStatusChange = (id: string, status: AccidentCase['status']) => {
    updateAccidentCase(id, {
      status,
      completedAt: status === '완료' ? new Date().toISOString() : undefined,
    });
    loadData();
  };

  /** 테스트용 샘플 사고사례 1건을 현재 브라우저(LocalStorage)에 추가합니다. */
  const handleAddSampleAccident = () => {
    if (accidentCases.some(c => c.id === SAMPLE_ACCIDENT_ID)) {
      alert('테스트 사고사례가 이미 등록되어 있습니다.');
      return;
    }
    if (
      !window.confirm(
        '테스트용 사고사례 1건을 등록하시겠습니까?\n\n' +
          '· 현장: 송도 역세권 2블럭 신축공사\n' +
          '· 사고 유형: 추락 (중상)\n' +
          '· 목격자 진술서 2매 · 재해 상황도 포함\n\n' +
          '사고원인 및 대책 보고서 / 목격자 진술서 / 재해(사고) 상황도 3종 서류를\n' +
          '바로 출력해 확인할 수 있습니다.',
      )
    ) {
      return;
    }
    try {
      saveAccidentCase(createSampleAccidentCase());
    } catch (error) {
      alert(error instanceof Error ? error.message : '사고사례를 저장하지 못했습니다.');
      return;
    }
    loadData();
    alert('테스트 사고사례가 등록되었습니다.\n사고사례 탭에서 🖨️ 사고보고서를 눌러 확인해 주세요.');
  };

  const handleClearAll = (type: 'suggestion' | 'workstop' | 'all') => {
    let confirmMessage = '';

    if (type === 'all') {
      confirmMessage =
        '⚠️ 모든 데이터를 삭제하시겠습니까?\n\n• 모든 건의사항\n• 모든 작업중지 요청\n\n이 작업은 취소할 수 없습니다!';
    } else if (type === 'suggestion') {
      confirmMessage = '⚠️ 모든 건의사항을 삭제하시겠습니까?\n\n이 작업은 취소할 수 없습니다!';
    } else {
      confirmMessage = '⚠️ 모든 작업중지 요청을 삭제하시겠습니까?\n\n이 작업은 취소할 수 없습니다!';
    }

    if (window.confirm(confirmMessage)) {
      const doubleConfirm = window.confirm('정말로 삭제하시겠습니까? 마지막 확인입니다.');

      if (doubleConfirm) {
        if (type === 'all') {
          clearAllSuggestions();
          clearAllWorkStops();
        } else if (type === 'suggestion') {
          clearAllSuggestions();
        } else {
          clearAllWorkStops();
        }
        loadData();
        alert('삭제가 완료되었습니다.');
      }
    }
  };

  const openSiteModal = (site?: Site) => {
    if (site) {
      setEditingSite(site);
      setSiteFormData({
        name: site.name,
        location: site.location,
        status: site.status,
      });
    } else {
      setEditingSite(null);
      setSiteFormData({
        name: '',
        location: '',
        status: 'active',
      });
    }
    setShowSiteModal(true);
  };

  const closeSiteModal = () => {
    setShowSiteModal(false);
    setEditingSite(null);
    setSiteFormData({
      name: '',
      location: '',
      status: 'active',
    });
  };

  const handleSiteSubmit = (e: React.FormEvent) => {
    e.preventDefault();

    if (!siteFormData.name.trim() || !siteFormData.location.trim()) {
      alert('현장명과 위치를 입력해주세요.');
      return;
    }

    if (editingSite) {
      // 수정 — 화면(로컬 사본)을 먼저 고치고 서버에도 반영합니다.
      updateSite(editingSite.id, siteFormData);
      void pushSiteUpdate(editingSite.id, siteFormData).then(ok => {
        if (!ok && isServerMode()) {
          alert('서버 반영에 실패했습니다. 화면에는 저장됐지만 다른 PC 에는 보이지 않을 수 있습니다.');
        }
        void syncSitesFromServer().then(() => loadData());
      });
      alert('현장이 수정되었습니다.');
    } else {
      // 추가 — 서버 모드에서는 서버가 번호를 정합니다.
      const newSite: Site = {
        id: generateSiteId(),
        ...siteFormData,
      };
      addSite(newSite);
      void pushSiteCreate(newSite).then(serverId => {
        if (serverId !== null && serverId !== newSite.id) {
          /* 서버가 다른 번호를 줬으면 서버 기준으로 사본을 다시 맞춥니다. */
          void syncSitesFromServer().then(() => loadData());
        } else if (isServerMode()) {
          void syncSitesFromServer().then(() => loadData());
        }
      });
      alert('새 현장이 추가되었습니다.');
    }

    loadData();
    closeSiteModal();
  };

  const handleDeleteSite = (id: number, name: string) => {
    const confirmMessage = `정말로 "${name}" 현장을 삭제하시겠습니까?\n\n이 작업은 취소할 수 없습니다.`;

    if (window.confirm(confirmMessage)) {
      deleteSite(id);
      void pushSiteDelete(id).then(ok => {
        if (!ok && isServerMode()) {
          alert('서버 반영에 실패했습니다. 다른 PC 에는 아직 남아 있을 수 있습니다.');
        }
        void syncSitesFromServer().then(() => loadData());
      });
      loadData();
      alert('현장이 삭제되었습니다.');
    }
  };

  const handleCompleteSite = (id: number, name: string) => {
    const confirmMessage = `"${name}" 현장을 준공 처리하시겠습니까?\n\n준공된 현장은 보관함으로 이동됩니다.\n이후 필요시 다시 복원할 수 있습니다.`;

    if (window.confirm(confirmMessage)) {
      moveSiteToCompleted(id);
      void pushSiteStatus(id, 'completed').then(() =>
        syncSitesFromServer().then(() => loadData()),
      );
      loadData();
      setSelectedSiteIds([]);
      alert('현장이 준공 처리되어 보관함으로 이동되었습니다.');
    }
  };

  const handleBatchCompleteSites = () => {
    if (selectedSiteIds.length === 0) {
      alert('준공 처리할 현장을 선택해주세요.');
      return;
    }

    const selectedSites = sites.filter(s => selectedSiteIds.includes(s.id));
    const siteNames = selectedSites.map(s => s.name).join('\n- ');

    const confirmMessage = `다음 ${selectedSiteIds.length}개 현장을 준공 처리하시겠습니까?\n\n- ${siteNames}\n\n준공된 현장은 '준공 현장' 탭에서 확인할 수 있습니다.`;

    if (window.confirm(confirmMessage)) {
      const ids = [...selectedSiteIds];
      ids.forEach(id => moveSiteToCompleted(id));
      void Promise.all(ids.map(id => pushSiteStatus(id, 'completed'))).then(() =>
        syncSitesFromServer().then(() => loadData()),
      );
      loadData();
      setSelectedSiteIds([]);
      alert(`${ids.length}개 현장이 준공 처리되었습니다.`);
    }
  };

  const toggleSiteSelection = (id: number) => {
    setSelectedSiteIds(prev =>
      prev.includes(id) ? prev.filter(sId => sId !== id) : [...prev, id],
    );
  };

  const toggleSelectAll = () => {
    if (selectedSiteIds.length === sites.length) {
      setSelectedSiteIds([]);
    } else {
      setSelectedSiteIds(sites.map(s => s.id));
    }
  };

  const handleRestoreSite = (id: number, name: string) => {
    const confirmMessage = `"${name}" 현장을 다시 운영 현장으로 복원하시겠습니까?`;

    if (window.confirm(confirmMessage)) {
      restoreSiteFromCompleted(id);
      loadData();
      alert('현장이 복원되었습니다.');
    }
  };

  const handleDeleteCompletedSite = (id: number, name: string) => {
    const confirmMessage = `정말로 "${name}" 준공 현장을 영구 삭제하시겠습니까?\n\n이 작업은 취소할 수 없습니다.`;

    if (window.confirm(confirmMessage)) {
      deleteCompletedSite(id);
      loadData();
      alert('준공 현장이 삭제되었습니다.');
    }
  };

  const handleSuggestionStatusChange = (id: string, status: Suggestion['status']) => {
    if (status === '완료') {
      openCompletionModal('suggestion', id);
      return;
    }
    updateSuggestion(id, { status });
    loadData();
  };

  const handleWorkStopStatusChange = (id: string, status: WorkStopRequest['status']) => {
    if (status === '작업재개') {
      openCompletionModal('workstop', id);
      return;
    }

    const updates: Partial<WorkStopRequest> = { status };
    if (status === '승인') {
      updates.approvedAt = new Date().toISOString();
      updates.approvedBy = '안전관리팀';
    }
    updateWorkStop(id, updates);
    loadData();
  };

  const getStatusBadgeClass = (status: string) => {
    switch (status) {
      case '접수':
      case '요청':
        return 'badge-warning';
      case '검토중':
      case '승인':
        return 'badge-info';
      case '완료':
      case '작업재개':
        return 'badge-success';
      case '반려':
        return 'badge-danger';
      default:
        return 'badge-info';
    }
  };

  const stats = {
    totalSuggestions: suggestions.length,
    pendingSuggestions: suggestions.filter(s => s.status === '접수' || s.status === '검토중')
      .length,
    totalWorkStops: workStops.length,
    activeWorkStops: workStops.filter(w => w.status === '요청' || w.status === '승인').length,
    totalSites: sites.length,
    activeSites: sites.filter(s => s.status === 'active').length,
    completedSites: completedSites.length,
    totalAccidents: accidentCases.length,
    pendingAccidents: accidentCases.filter(a => a.status === '접수' || a.status === '조사중')
      .length,
    staffIssues: staffIssues.length,
    staffExpired: staffIssues.filter(i => i.compliance.level === 'expired').length,
    staffSoon: staffIssues.filter(i => i.compliance.level === 'soon').length,
    staffDocs: staffIssues.filter(i => i.appointmentMissing || i.newTrainingMissing).length,
  };

  // 로그인하지 않은 경우
  if (!isLoggedIn) {
    return (
      <div className="admin-page">
        <div className="container">
          <div className="page-header">
            <button className="back-button" onClick={() => onNavigate('home')}>
              ← 뒤로가기
            </button>
            <h1>관리자 대시보드</h1>
            <p>현장 안전 관리 현황</p>
          </div>

          <div className="access-denied">
            <div className="access-denied-icon">🔒</div>
            <h2>접근 권한이 필요합니다</h2>
            <p>관리자 대시보드에 접근하려면 로그인이 필요합니다.</p>
            <button className="btn btn-primary" onClick={() => onNavigate('home')}>
              홈으로 돌아가기
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="admin-page">
      <div className="container">
        <div className="page-header">
          <button className="back-button" onClick={() => onNavigate('home')}>
            ← 뒤로가기
          </button>
          <h1>관리자 대시보드</h1>
          <p>현장 안전 관리 현황</p>
        </div>

        {/* Statistics */}
        <div className="stats-grid">
          <div className="stat-card">
            <div className="stat-icon">🛑</div>
            <div className="stat-content">
              <h3>작업중지</h3>
              <div className="stat-value">{stats.totalWorkStops}</div>
              <div className="stat-label">
                진행중: <strong>{stats.activeWorkStops}</strong>
              </div>
            </div>
          </div>

          <div className="stat-card">
            <div className="stat-icon">💡</div>
            <div className="stat-content">
              <h3>건의사항</h3>
              <div className="stat-value">{stats.totalSuggestions}</div>
              <div className="stat-label">
                대기중: <strong>{stats.pendingSuggestions}</strong>
              </div>
            </div>
          </div>

          <div className="stat-card">
            <div className="stat-icon">⚠️</div>
            <div className="stat-content">
              <h3>사고사례</h3>
              <div className="stat-value">{stats.totalAccidents}</div>
              <div className="stat-label">
                대기중: <strong>{stats.pendingAccidents}</strong>
              </div>
            </div>
          </div>

          <div className="stat-card">
            <div className="stat-icon">🏗️</div>
            <div className="stat-content">
              <h3>현장</h3>
              <div className="stat-value">{stats.totalSites}</div>
              <div className="stat-label">
                운영중: <strong>{stats.activeSites}</strong>
              </div>
            </div>
          </div>

          <div
            className={`stat-card ${stats.staffIssues > 0 ? 'stat-card-alert' : ''}`}
            onClick={() => setActiveTab('staff')}
            role="button"
            tabIndex={0}
            onKeyDown={e => {
              if (e.key === 'Enter' || e.key === ' ') setActiveTab('staff');
            }}
          >
            <div className="stat-icon">⏰</div>
            <div className="stat-content">
              <h3>안전인력 점검</h3>
              <div className="stat-value">{stats.staffIssues}</div>
              <div className="stat-label">
                만료 <strong>{stats.staffExpired}</strong> · 임박 <strong>{stats.staffSoon}</strong>
              </div>
            </div>
          </div>
        </div>

        {/* Tabs */}
        <div className="tabs">
          <button
            className={`tab ${activeTab === 'workstops' ? 'active' : ''}`}
            onClick={() => setActiveTab('workstops')}
          >
            작업중지권 ({workStops.length})
          </button>
          <button
            className={`tab ${activeTab === 'suggestions' ? 'active' : ''}`}
            onClick={() => setActiveTab('suggestions')}
          >
            건의사항 ({suggestions.length})
          </button>
          <button
            className={`tab ${activeTab === 'accidents' ? 'active' : ''}`}
            onClick={() => setActiveTab('accidents')}
          >
            사고사례 ({accidentCases.length})
          </button>
          <button
            className={`tab ${activeTab === 'registry' ? 'active' : ''}`}
            onClick={() => setActiveTab('registry')}
          >
            📋 통합 목록
          </button>
          <button
            className={`tab ${activeTab === 'trend' ? 'active' : ''}`}
            onClick={() => setActiveTab('trend')}
          >
            📈 경향분석
          </button>
          <button
            className={`tab ${activeTab === 'staff' ? 'active' : ''}`}
            onClick={() => setActiveTab('staff')}
          >
            안전인력 점검 ({staffIssues.length})
          </button>
          <button
            className={`tab ${activeTab === 'sites' ? 'active' : ''}`}
            onClick={() => setActiveTab('sites')}
          >
            현장 관리 ({sites.length})
          </button>
          <button
            className={`tab ${activeTab === 'completed' ? 'active' : ''}`}
            onClick={() => setActiveTab('completed')}
          >
            준공 현장 ({completedSites.length})
          </button>
          <button
            className={`tab ${activeTab === 'accounts' ? 'active' : ''}`}
            onClick={() => setActiveTab('accounts')}
          >
            🔑 계정 관리 ({accounts.length})
          </button>
          <button
            className={`tab ${activeTab === 'audit' ? 'active' : ''}`}
            onClick={() => {
              setActiveTab('audit');
              setAuditNotice('');
            }}
          >
            🧾 감사 로그 ({auditTotal})
          </button>
          <button
            className={`tab ${activeTab === 'backup' ? 'active' : ''}`}
            onClick={() => {
              setActiveTab('backup');
              clearBackupNotice();
            }}
          >
            💾 백업/복원
          </button>
        </div>

        {/* Management Actions */}
        <div className="management-actions">
          {activeTab === 'sites' && (
            <>
              <button className="btn-manage btn-add-site" onClick={() => openSiteModal()}>
                ➕ 새 현장 추가
              </button>
              <button className="btn-manage btn-site-migrate" onClick={openSiteMigration}>
                🧩 현장 목록 정비
                {siteMigration && siteMigration.changes.length > 0 && (
                  <span className="btn-migrate-count">{siteMigration.changes.length}</span>
                )}
              </button>
            </>
          )}
          {activeTab === 'completed' && (
            <button
              className="btn-manage btn-info"
              onClick={() =>
                alert(
                  '준공된 현장은 보관 상태입니다.\n필요시 개별적으로 복원하거나 삭제할 수 있습니다.',
                )
              }
            >
              ℹ️ 준공 현장 안내
            </button>
          )}
          {activeTab === 'accidents' && (
            <button className="btn-manage btn-add-sample" onClick={handleAddSampleAccident}>
              🧪 테스트 사고사례 추가
            </button>
          )}
          {activeTab === 'registry' && (
            <button
              className="btn-manage btn-info"
              onClick={() =>
                alert(
                  '전사 사고사례 통합 목록입니다.\n\n' +
                    '· 구분(사고/질병) · 현장 · 심각도 · 원인 분류 · 검토 상태 · 기간으로 걸러 볼 수 있습니다.\n' +
                    '· 지금 화면에 보이는 목록 그대로 CSV 로 내려받아 엑셀에서 활용할 수 있습니다.\n' +
                    '· 줄을 누르면 유형에 맞는 A4 서류가 열립니다.',
                )
              }
            >
              ℹ️ 통합 목록 안내
            </button>
          )}
          {(activeTab === 'workstops' || activeTab === 'suggestions') && (
            <>
              <button
                className="btn-manage btn-clear-current"
                onClick={() =>
                  handleClearAll(activeTab === 'workstops' ? 'workstop' : 'suggestion')
                }
              >
                🗑️ {activeTab === 'workstops' ? '작업중지 전체 삭제' : '건의사항 전체 삭제'}
              </button>
              <button className="btn-manage btn-clear-all" onClick={() => handleClearAll('all')}>
                ⚠️ 모든 데이터 삭제
              </button>
            </>
          )}
        </div>

        {/* Work Stops Tab */}
        {activeTab === 'workstops' && (
          <div className="content-section">
            {workStops.length === 0 ? (
              <div className="empty-state">
                <div className="empty-icon">📋</div>
                <p>작업중지 요청이 없습니다.</p>
              </div>
            ) : (
              <div className="items-list">
                {workStops.map(workStop => (
                  <div key={workStop.id} className="item-card danger-item">
                    <div className="item-header">
                      <div>
                        <h3>{workStop.siteName}</h3>
                        <p className="item-meta">
                          {workStop.workerName} · {formatDate(workStop.createdAt)}
                        </p>
                      </div>
                      <span className={`badge ${getStatusBadgeClass(workStop.status)}`}>
                        {workStop.status}
                      </span>
                    </div>

                    <div className="item-body">
                      <div className="item-info">
                        <span className="info-label">위험 유형:</span>
                        <span className="info-value danger">{workStop.dangerType}</span>
                      </div>
                      <div className="item-info">
                        <span className="info-label">발생 위치:</span>
                        <span className="info-value">{workStop.location}</span>
                      </div>
                      <div className="item-info">
                        <span className="info-label">연락처:</span>
                        <span className="info-value">{workStop.phone}</span>
                      </div>
                      <div className="item-description">
                        <strong>상황 설명:</strong>
                        <p>{workStop.description}</p>
                      </div>
                      {workStop.images && workStop.images.length > 0 && (
                        <div className="item-images">
                          <strong>첨부 사진:</strong>
                          <div className="admin-image-grid">
                            {workStop.images.map((img, idx) => (
                              <a
                                key={idx}
                                href={img}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="admin-image-item"
                              >
                                <img src={img} alt={`위험 상황 ${idx + 1}`} />
                              </a>
                            ))}
                          </div>
                        </div>
                      )}
                      {workStop.status === '작업재개' && workStop.remarks && (
                        <div className="completion-info">
                          <strong>조치 내용:</strong>
                          <p>{workStop.remarks}</p>
                          <div className="completion-meta">
                            처리 완료: {formatDate(workStop.resumedAt!)}
                          </div>
                          {workStop.resumeImages && workStop.resumeImages.length > 0 && (
                            <div className="item-images">
                              <strong>조치 사진:</strong>
                              <div className="admin-image-grid">
                                {workStop.resumeImages.map((img, idx) => (
                                  <a
                                    key={idx}
                                    href={img}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="admin-image-item"
                                  >
                                    <img src={img} alt={`조치 사진 ${idx + 1}`} />
                                  </a>
                                ))}
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    <div className="item-actions">
                      {workStop.status === '요청' && (
                        <>
                          <button
                            className="btn btn-sm btn-danger"
                            onClick={() => handleWorkStopStatusChange(workStop.id, '승인')}
                          >
                            작업중지 승인
                          </button>
                          <button
                            className="btn btn-sm btn-secondary"
                            onClick={() => handleWorkStopStatusChange(workStop.id, '반려')}
                          >
                            반려
                          </button>
                        </>
                      )}
                      {workStop.status === '승인' && (
                        <button
                          className="btn btn-sm btn-primary"
                          onClick={() => handleWorkStopStatusChange(workStop.id, '작업재개')}
                        >
                          작업 재개 승인
                        </button>
                      )}
                      <button
                        className="btn btn-sm btn-delete"
                        onClick={() => handleDelete('workstop', workStop.id, workStop.siteName)}
                        title="삭제"
                      >
                        🗑️ 삭제
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Suggestions Tab */}
        {activeTab === 'suggestions' && (
          <div className="content-section">
            {suggestions.length === 0 ? (
              <div className="empty-state">
                <div className="empty-icon">📋</div>
                <p>건의사항이 없습니다.</p>
              </div>
            ) : (
              <div className="items-list">
                {suggestions.map(suggestion => (
                  <div key={suggestion.id} className="item-card">
                    <div className="item-header">
                      <div>
                        <h3>{suggestion.title}</h3>
                        <p className="item-meta">
                          {suggestion.siteName} · {suggestion.workerName} ·{' '}
                          {formatDate(suggestion.createdAt)}
                        </p>
                      </div>
                      <span className={`badge ${getStatusBadgeClass(suggestion.status)}`}>
                        {suggestion.status}
                      </span>
                    </div>

                    <div className="item-body">
                      <div className="item-info">
                        <span className="info-label">분류:</span>
                        <span className="info-value">{suggestion.category}</span>
                      </div>
                      <div className="item-info">
                        <span className="info-label">연락처:</span>
                        <span className="info-value">{suggestion.phone}</span>
                      </div>
                      <div className="item-description">
                        <strong>내용:</strong>
                        <p>{suggestion.content}</p>
                      </div>
                      {suggestion.images && suggestion.images.length > 0 && (
                        <div className="item-images">
                          <strong>첨부 사진:</strong>
                          <div className="admin-image-grid">
                            {suggestion.images.map((img, idx) => (
                              <a
                                key={idx}
                                href={img}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="admin-image-item"
                              >
                                <img src={img} alt={`첨부 사진 ${idx + 1}`} />
                              </a>
                            ))}
                          </div>
                        </div>
                      )}
                      {suggestion.status === '완료' && suggestion.response && (
                        <div className="completion-info">
                          <strong>처리 내용:</strong>
                          <p>{suggestion.response}</p>
                          <div className="completion-meta">
                            처리 완료: {formatDate(suggestion.respondedAt!)}
                          </div>
                          {suggestion.responseImages && suggestion.responseImages.length > 0 && (
                            <div className="item-images">
                              <strong>처리 사진:</strong>
                              <div className="admin-image-grid">
                                {suggestion.responseImages.map((img, idx) => (
                                  <a
                                    key={idx}
                                    href={img}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="admin-image-item"
                                  >
                                    <img src={img} alt={`처리 사진 ${idx + 1}`} />
                                  </a>
                                ))}
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    <div className="item-actions">
                      {suggestion.status === '접수' && (
                        <>
                          <button
                            className="btn btn-sm btn-primary"
                            onClick={() => handleSuggestionStatusChange(suggestion.id, '검토중')}
                          >
                            검토 시작
                          </button>
                          <button
                            className="btn btn-sm btn-secondary"
                            onClick={() => handleSuggestionStatusChange(suggestion.id, '반려')}
                          >
                            반려
                          </button>
                        </>
                      )}
                      {suggestion.status === '검토중' && (
                        <button
                          className="btn btn-sm btn-primary"
                          onClick={() => handleSuggestionStatusChange(suggestion.id, '완료')}
                        >
                          완료 처리
                        </button>
                      )}
                      <button
                        className="btn btn-sm btn-delete"
                        onClick={() => handleDelete('suggestion', suggestion.id, suggestion.title)}
                        title="삭제"
                      >
                        🗑️ 삭제
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Sites Tab */}
        {activeTab === 'sites' && (
          <div className="content-section">
            {siteMigrationNotice && (
              <div className="backup-notice is-ok">✅ {siteMigrationNotice}</div>
            )}
            {siteMigration && siteMigration.changes.length > 0 && !siteMigrationOpen && (
              <div className="site-migrate-hint">
                <div>
                  <strong>이 PC 의 현장 목록이 표준 16곳과 다릅니다.</strong>
                  <p>
                    현재 운영 {siteMigration.current.active}곳 · 준공{' '}
                    {siteMigration.current.completed}곳 → 정비하면 운영{' '}
                    {siteMigration.after.active}곳 · 준공 {siteMigration.after.completed}곳이
                    됩니다. 기존 현장은 지우지 않고 빠진 현장만 채웁니다.
                  </p>
                </div>
                <button className="btn btn-primary btn-sm" onClick={openSiteMigration}>
                  🧩 미리보기
                </button>
              </div>
            )}
            {sites.length === 0 ? (
              <div className="empty-state">
                <div className="empty-icon">🏗️</div>
                <p>등록된 현장이 없습니다.</p>
                <button className="btn btn-primary" onClick={() => openSiteModal()}>
                  새 현장 추가하기
                </button>
              </div>
            ) : (
              <>
                <div className="batch-actions">
                  <div className="batch-select">
                    <label className="checkbox-label">
                      <input
                        type="checkbox"
                        checked={selectedSiteIds.length === sites.length && sites.length > 0}
                        onChange={toggleSelectAll}
                      />
                      전체 선택 ({selectedSiteIds.length}/{sites.length})
                    </label>
                  </div>
                  {selectedSiteIds.length > 0 && (
                    <button className="btn btn-success" onClick={handleBatchCompleteSites}>
                      ✅ 선택한 현장 준공 처리 ({selectedSiteIds.length})
                    </button>
                  )}
                </div>
                <div className="sites-management-list">
                  {sites.map(site => (
                    <div
                      key={site.id}
                      className={`site-management-card ${selectedSiteIds.includes(site.id) ? 'selected' : ''}`}
                    >
                      <div className="site-management-header">
                        <label className="site-checkbox">
                          <input
                            type="checkbox"
                            checked={selectedSiteIds.includes(site.id)}
                            onChange={() => toggleSiteSelection(site.id)}
                          />
                        </label>
                        <div>
                          <h3>{site.name}</h3>
                          <p className="site-meta">📍 {site.location}</p>
                        </div>
                        <span
                          className={`badge ${site.status === 'active' ? 'badge-success' : 'badge-secondary'}`}
                        >
                          {site.status === 'active' ? '운영중' : '중단'}
                        </span>
                      </div>

                      <div className="site-management-actions">
                        <button
                          className="btn btn-sm btn-primary"
                          onClick={() => openSiteModal(site)}
                        >
                          ✏️ 수정
                        </button>
                        <button
                          className="btn btn-sm btn-secondary"
                          onClick={() => {
                            const newStatus = site.status === 'active' ? 'inactive' : 'active';
                            updateSite(site.id, { status: newStatus });
                            loadData();
                          }}
                        >
                          {site.status === 'active' ? '⏸️ 중단' : '▶️ 재개'}
                        </button>
                        <button
                          className="btn btn-sm btn-success"
                          onClick={() => handleCompleteSite(site.id, site.name)}
                          title="준공 처리"
                        >
                          ✅ 준공
                        </button>
                        <button
                          className="btn btn-sm btn-delete"
                          onClick={() => handleDeleteSite(site.id, site.name)}
                          title="삭제"
                        >
                          🗑️ 삭제
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        )}

        {/* Accident Cases Tab */}
        {activeTab === 'accidents' && (
          <div className="content-section">
            {accidentCases.length === 0 ? (
              <div className="empty-state">
                <div className="empty-icon">⚠️</div>
                <p>사고사례가 없습니다.</p>
              </div>
            ) : (
              <div className="items-list">
                {accidentCases.map(accident => (
                  <div key={accident.id} className="item-card">
                    <div className="item-header">
                      <div className="item-title-section">
                        <h3>
                          {accident.siteName} - {accident.accidentType}
                        </h3>
                        <span className={`badge ${getStatusBadgeClass(accident.status)}`}>
                          {accident.status}
                        </span>
                      </div>
                      <div className="item-meta">
                        <span>🗓️ 사고일시: {formatDate(accident.accidentDate)}</span>
                        <span>📍 {accident.location}</span>
                        <span className={`severity-badge severity-${accident.severity}`}>
                          심각도: {accident.severity}
                        </span>
                      </div>
                    </div>

                    <div className="item-content">
                      <div className="accident-info-grid">
                        <div className="info-item">
                          <strong>피해자:</strong>
                          <p>
                            {accident.victimName}
                            {accident.victimAge ? ` (${accident.victimAge}세)` : ''}
                          </p>
                        </div>
                        <div className="info-item">
                          <strong>입사일:</strong>
                          <p>
                            {accident.victimHireDate
                              ? formatDateKo(accident.victimHireDate)
                              : '미입력'}
                            {accident.victimHireDate && (
                              <span className="accident-tenure">
                                근속 {formatTenure(accident.victimHireDate, accident.accidentDate)}
                              </span>
                            )}
                          </p>
                        </div>
                        <div className="info-item">
                          <strong>보고자:</strong>
                          <p>
                            {accident.reporterName} ({accident.reporterPhone})
                          </p>
                        </div>
                        <div className="info-item">
                          <strong>재해조사표:</strong>
                          <p>{accident.disasterReportSubmitted || '미제출'}</p>
                        </div>
                        <div className="info-item">
                          <strong>처리결과:</strong>
                          <p>{accident.treatmentResult || '미처리'}</p>
                        </div>
                        <div className="info-item">
                          <strong>직종/결혼:</strong>
                          <p>
                            {accident.victimJobType || '-'} / {accident.victimMaritalStatus || '-'}
                          </p>
                        </div>
                        <div className="info-item">
                          <strong>가족관계:</strong>
                          <p>{accident.victimFamily || '-'}</p>
                        </div>
                        <div className="info-item">
                          <strong>피해자 연락처:</strong>
                          <p>{accident.victimPhone || '미입력'}</p>
                        </div>
                        <div className="info-item">
                          <strong>재해 발생:</strong>
                          <p>
                            {accident.disasterDate ? formatDateKo(accident.disasterDate) : '-'}
                            {' · '}
                            {accident.disasterPlace || accident.location}
                          </p>
                        </div>
                        <div className="info-item">
                          <strong>목격자 진술:</strong>
                          <p>
                            {accident.witnesses?.length
                              ? `${accident.witnesses.length}건`
                              : '미등록'}
                          </p>
                        </div>
                      </div>

                      {/* 재해 상황도 */}
                      {accident.situationDiagram && (
                        <div className="info-item">
                          <strong>재해 상황도:</strong>
                          <a
                            href={accident.situationDiagram}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="accident-diagram-thumb"
                            title="클릭하면 원본 크기로 확인"
                          >
                            <img src={accident.situationDiagram} alt="재해 상황도" />
                          </a>
                          {accident.situationNote && (
                            <p className="accident-diagram-note">{accident.situationNote}</p>
                          )}
                        </div>
                      )}

                      {/* 목격자 진술서 요약 */}
                      {accident.witnesses && accident.witnesses.length > 0 && (
                        <div className="info-item">
                          <strong>목격자 진술서:</strong>
                          <ul className="accident-witness-list">
                            {accident.witnesses.map((w, wi) => (
                              <li key={w.id}>
                                <span className="accident-witness-no">{wi + 1}</span>
                                <strong>{w.name}</strong>
                                {w.relation && (
                                  <span className="accident-witness-meta"> ({w.relation})</span>
                                )}
                                <p className="accident-witness-text">{w.statement}</p>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}

                      <div className="info-item">
                        <strong>사고 경위:</strong>
                        <p>{accident.description}</p>
                      </div>
                      <div className="info-item">
                        <strong>사고 원인:</strong>
                        <p>{accident.cause}</p>
                      </div>
                      <div className="info-item">
                        <strong>재발 방지 대책:</strong>
                        <p>{accident.preventiveMeasures}</p>
                      </div>

                      {accident.images && accident.images.length > 0 && (
                        <div className="item-images">
                          <strong>사고 현장 사진:</strong>
                          <div className="admin-image-grid">
                            {accident.images.map((img, idx) => (
                              <a
                                key={idx}
                                href={img}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="admin-image-item"
                              >
                                <img src={img} alt={`사고 현장 ${idx + 1}`} />
                              </a>
                            ))}
                          </div>
                        </div>
                      )}

                      {accident.status === '완료' && accident.investigationResult && (
                        <div className="completion-info">
                          <strong>조사 결과:</strong>
                          <p>{accident.investigationResult}</p>
                          <div className="completion-meta">
                            조사 완료: {formatDate(accident.completedAt!)}
                          </div>
                          {accident.investigationImages &&
                            accident.investigationImages.length > 0 && (
                              <div className="item-images">
                                <strong>조사 결과 사진:</strong>
                                <div className="admin-image-grid">
                                  {accident.investigationImages.map((img, idx) => (
                                    <a
                                      key={idx}
                                      href={img}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="admin-image-item"
                                    >
                                      <img src={img} alt={`조사 결과 ${idx + 1}`} />
                                    </a>
                                  ))}
                                </div>
                              </div>
                            )}
                        </div>
                      )}

                      <p className="item-date">제출일: {formatDate(accident.createdAt)}</p>
                    </div>

                    <div className="item-actions">
                      <button
                        className="btn btn-sm btn-report"
                        onClick={() => setReportCase(accident)}
                        title="A4 사고보고서 출력"
                      >
                        🖨️ 사고보고서
                      </button>
                      {accident.status === '접수' && (
                        <button
                          className="btn btn-sm btn-primary"
                          onClick={() => handleAccidentStatusChange(accident.id, '조사중')}
                        >
                          조사 시작
                        </button>
                      )}
                      {accident.status === '조사중' && (
                        <button
                          className="btn btn-sm btn-primary"
                          onClick={() => handleAccidentStatusChange(accident.id, '완료')}
                        >
                          조사 완료
                        </button>
                      )}
                      <button
                        className="btn btn-sm btn-delete"
                        onClick={() =>
                          handleDelete(
                            'accident',
                            accident.id,
                            `${accident.siteName} - ${accident.accidentType}`,
                          )
                        }
                        title="삭제"
                      >
                        🗑️ 삭제
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Accident Registry Tab — 전사 통합 목록 (필터·검색·정렬·CSV) */}
        {activeTab === 'registry' && (
          <div className="content-section">
            <AccidentRegistry
              cases={accidentCases}
              onOpenReport={accident => setReportCase(accident)}
              onReview={accident => setReviewCase(accident)}
              onStatusChange={handleAccidentStatusChange}
              onRestored={loadData}
              onDelete={accident =>
                handleDelete(
                  'accident',
                  accident.id,
                  `${accident.siteName} - ${
                    getCaseKind(accident) === '질병'
                      ? accident.diseaseOpinion?.diseaseName || '질병'
                      : accident.accidentType
                  }`,
                )
              }
            />
          </div>
        )}

        {/* Accident Trend Tab — 경향분석 · 재해율 */}
        {activeTab === 'trend' && (
          <div className="content-section">
            <AccidentTrend
              cases={accidentCases}
              onPrintReport={(filtered, periodLabel) =>
                setReviewReport({ cases: filtered, periodLabel })
              }
            />
          </div>
        )}

        {/* Staff Compliance Tab */}
        {activeTab === 'staff' && (
          <div className="content-section">
            <div className="staff-check-note">
              <p>
                <strong>점검 기준</strong> — 직무교육 <strong>이수일</strong>을 기준으로 유효기간
                만료일을 계산합니다. 만료 {SOON_DAYS}일 전부터 ‘만료임박’으로 표시됩니다.
              </p>
              <ul className="staff-rule-list">
                {TRAINING_ROLES.map(role => {
                  const rule = TRAINING_RULE[role];
                  if (!rule) return null;
                  return (
                    <li key={role}>
                      <strong>{role}</strong> — 이수일로부터 {rule.years}년
                      {rule.hours ? ` (${rule.hours})` : ''}
                    </li>
                  );
                })}
                <li className="staff-rule-excluded">
                  관리감독자 · 안전담당자 — 직무교육 대상 아님 (신규교육 8시간만 확인)
                </li>
              </ul>
            </div>

            {/* 현장별 요약 */}
            {siteSummaries.length > 0 && (
              <div className="staff-site-summary">
                <h3>현장별 현황</h3>
                <div className="staff-site-grid">
                  {siteSummaries.map(sum => (
                    <button
                      key={sum.siteId}
                      className={`staff-site-card ${sum.issues > 0 ? 'has-issue' : ''}`}
                      onClick={() => onNavigate('site-detail', sum.siteId, 'info')}
                      title={`${sum.siteName} 상세로 이동`}
                    >
                      <span className="staff-site-name">{sum.siteName}</span>
                      <span className="staff-site-count">등록 {sum.total}명</span>
                      <span className="staff-site-badges">
                        {sum.expired > 0 && (
                          <span className="sd-dd sd-dd-expired">만료 {sum.expired}</span>
                        )}
                        {sum.soon > 0 && <span className="sd-dd sd-dd-soon">임박 {sum.soon}</span>}
                        {sum.missing > 0 && (
                          <span className="sd-dd sd-dd-missing">미입력 {sum.missing}</span>
                        )}
                        {sum.issues === 0 && <span className="sd-dd sd-dd-ok">정상</span>}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* 조치 필요 목록 */}
            {staffIssues.length === 0 ? (
              <div className="empty-state">
                <div className="empty-icon">✅</div>
                <p>조치가 필요한 안전인력이 없습니다.</p>
                <p className="empty-hint">
                  현장 상세 &gt; 관리자(안전인력)에서 선임일과 직무교육 이수일을 등록하면 여기에서
                  자동으로 점검됩니다.
                </p>
              </div>
            ) : (
              <div className="items-list">
                {staffIssues.map(issue => (
                  <div
                    key={`${issue.siteId}-${issue.staff.id}`}
                    className={`item-card staff-issue-card is-${issue.compliance.level}`}
                  >
                    <div className="item-header">
                      <div>
                        <h3>
                          {issue.staff.name || '성명 미입력'}
                          <span className="staff-role-tag">{issue.staff.role}</span>
                        </h3>
                        <p className="item-meta">
                          {issue.siteName}
                          {issue.staff.phone ? ` · ☎ ${issue.staff.phone}` : ''}
                        </p>
                      </div>
                      {/* 직무교육 대상자에게만 D-day 배지 표시 */}
                      {issue.compliance.level !== 'none' && (
                        <span className={`sd-dd sd-dd-${issue.compliance.level}`}>
                          {issue.compliance.label === '해임'
                            ? '해임'
                            : `교육 ${issue.compliance.label}`}
                        </span>
                      )}
                    </div>

                    <div className="item-body">
                      <p className="staff-issue-message">{issue.compliance.message}</p>

                      <div className="staff-issue-dates">
                        <span>
                          선임일 <strong>{issue.staff.appointedAt || '-'}</strong>
                        </span>
                        <span>
                          직무교육 <strong>{issue.staff.trainingDate || '-'}</strong>
                        </span>
                        <span>
                          다음 교육 <strong>{issue.compliance.dueDate || '-'}</strong>
                        </span>
                      </div>

                      {issue.appointmentMissing && (
                        <p className="staff-issue-extra">
                          ⚠️ 선임일(지정일)이 입력되지 않았습니다.
                        </p>
                      )}
                      {issue.newTrainingMissing && (
                        <p className="staff-issue-extra">
                          ⚠️ {issue.staff.role} 신규교육(8시간)을 이수하지 않았습니다.
                        </p>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Accounts Tab */}
        {activeTab === 'accounts' && (
          <div className="content-section">
            <div className="acct-head">
              <div>
                <h2 className="acct-title">🔑 관리자 계정</h2>
                <p className="acct-desc">
                  사람마다 계정을 따로 만들어야 <strong>누가 언제 어떤 문서를 작성했는지</strong> 기록에
                  남습니다. 계정 관리·감사 로그 삭제는 최고관리자만 할 수 있습니다.
                </p>
              </div>
              <div className="acct-my">
                <span className="acct-my-label">내 계정</span>
                <span className="acct-my-name">
                  {mySession?.name || '-'}
                  <em>({mySession?.username || '-'})</em>
                </span>
                <span className={`acct-role ${myRole === 'owner' ? 'is-owner' : ''}`}>
                  {myRole ? roleLabel(myRole) : '-'}
                </span>
              </div>
            </div>

            {!isOwner && (
              <div className="backup-notice is-error">
                ⚠️ 계정 추가·권한 변경·삭제는 <strong>최고관리자</strong>만 할 수 있습니다. 조회만
                가능합니다.
              </div>
            )}

            {accountNotice && <div className="backup-notice is-ok">✅ {accountNotice}</div>}
            {accountError && <div className="backup-notice is-error">⚠️ {accountError}</div>}

            {/* 계정 목록 */}
            <div className="acct-table-wrap">
              <table className="acct-table">
                <thead>
                  <tr>
                    <th>성명</th>
                    <th>아이디</th>
                    <th>권한</th>
                    <th>최근 로그인</th>
                    <th>상태</th>
                    <th>관리</th>
                  </tr>
                </thead>
                <tbody>
                  {accounts.length === 0 && (
                    <tr>
                      <td colSpan={6} className="acct-empty">
                        계정이 없습니다.
                      </td>
                    </tr>
                  )}
                  {accounts.map(account => {
                    const isMe = account.id === mySession?.accountId;
                    return (
                      <tr key={account.id} className={account.disabled ? 'is-disabled' : ''}>
                        <td>
                          <span className="acct-name">{account.name || '(이름 없음)'}</span>
                          {isMe && <span className="acct-me">나</span>}
                          {account.mustChangePassword && (
                            <span className="acct-warn">기본 비밀번호</span>
                          )}
                        </td>
                        <td className="acct-id">{account.username}</td>
                        <td>
                          <span
                            className={`acct-role ${account.role === 'owner' ? 'is-owner' : ''}`}
                          >
                            {roleLabel(account.role)}
                          </span>
                        </td>
                        <td className="acct-time">
                          {account.lastLoginAt ? formatAuditTime(account.lastLoginAt) : '없음'}
                        </td>
                        <td>
                          {account.disabled ? (
                            <span className="acct-state is-off">사용 중지</span>
                          ) : (
                            <span className="acct-state is-on">사용</span>
                          )}
                        </td>
                        <td>
                          <div className="acct-actions">
                            <button
                              type="button"
                              className="acct-btn"
                              disabled={!isOwner}
                              onClick={() => {
                                setPwdTarget(account);
                                setPwdValue('');
                                clearAccountNotice();
                              }}
                            >
                              비밀번호
                            </button>
                            <button
                              type="button"
                              className="acct-btn"
                              disabled={!isOwner}
                              onClick={() => handleRenameAccount(account)}
                            >
                              성명 변경
                            </button>
                            <button
                              type="button"
                              className="acct-btn"
                              disabled={!isOwner || isMe}
                              onClick={() => handleRoleChange(account, account.role === 'owner' ? 'manager' : 'owner')}
                            >
                              {account.role === 'owner' ? '관리자로' : '최고관리자로'}
                            </button>
                            <button
                              type="button"
                              className="acct-btn"
                              disabled={!isOwner || isMe}
                              onClick={() => handleToggleDisabled(account)}
                            >
                              {account.disabled ? '사용 재개' : '사용 중지'}
                            </button>
                            <button
                              type="button"
                              className="acct-btn is-danger"
                              disabled={!isOwner || isMe}
                              onClick={() => handleDeleteAccount(account)}
                            >
                              삭제
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* 비밀번호 변경 */}
            {pwdTarget && (
              <section className="acct-card">
                <h3>
                  🔒 비밀번호 변경 — {pwdTarget.name}({pwdTarget.username})
                </h3>
                <div className="acct-pwd-row">
                  <input
                    type="password"
                    className="acct-input"
                    placeholder={`새 비밀번호 (${4}자 이상)`}
                    value={pwdValue}
                    onChange={e => setPwdValue(e.target.value)}
                    autoComplete="new-password"
                  />
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={handlePasswordSave}
                    disabled={accountBusy || !pwdValue}
                  >
                    {accountBusy ? '저장 중…' : '저장'}
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => {
                      setPwdTarget(null);
                      setPwdValue('');
                    }}
                  >
                    취소
                  </button>
                </div>
                <p className="acct-hint">
                  본인이 직접 입력하지 않아도 됩니다. 새 비밀번호를 정해 본인에게 전달하고, 첫
                  로그인 후 직접 바꾸도록 안내하세요.
                </p>
              </section>
            )}

            {/* 계정 추가 */}
            <section className="acct-card">
              <h3>➕ 계정 추가</h3>
              <form className="acct-form" onSubmit={handleCreateAccount}>
                <label className="acct-field">
                  <span>성명</span>
                  <input
                    type="text"
                    className="acct-input"
                    placeholder="예: 홍길동 (문서 작성자로 기록됩니다)"
                    value={newAccount.name}
                    onChange={e => setNewAccount({ ...newAccount, name: e.target.value })}
                    disabled={!isOwner}
                    required
                  />
                </label>
                <label className="acct-field">
                  <span>아이디</span>
                  <input
                    type="text"
                    className="acct-input"
                    placeholder="영문·숫자·밑줄 4~20자"
                    value={newAccount.username}
                    onChange={e => setNewAccount({ ...newAccount, username: e.target.value })}
                    disabled={!isOwner}
                    autoComplete="off"
                    required
                  />
                </label>
                <label className="acct-field">
                  <span>권한</span>
                  <select
                    className="acct-input"
                    value={newAccount.role}
                    onChange={e =>
                      setNewAccount({ ...newAccount, role: e.target.value as AccountRole })
                    }
                    disabled={!isOwner}
                  >
                    <option value="manager">관리자 — 문서 작성·수정</option>
                    <option value="owner">최고관리자 — 계정·감사 관리 포함</option>
                  </select>
                </label>
                <label className="acct-field">
                  <span>초기 비밀번호</span>
                  <input
                    type="text"
                    className="acct-input"
                    placeholder="4자 이상"
                    value={newAccount.password}
                    onChange={e => setNewAccount({ ...newAccount, password: e.target.value })}
                    disabled={!isOwner}
                    autoComplete="off"
                    required
                  />
                </label>
                <div className="acct-form-actions">
                  <button
                    type="submit"
                    className="btn btn-primary"
                    disabled={!isOwner || accountBusy}
                  >
                    {accountBusy ? '추가 중…' : '계정 추가'}
                  </button>
                </div>
              </form>
              <p className="acct-hint">
                초기 비밀번호는 본인에게 직접 전달하세요. 화면에는 다시 표시되지 않습니다.
              </p>
            </section>
          </div>
        )}

        {/* Audit Log Tab */}
        {activeTab === 'audit' && (
          <div className="content-section">
            <div className="acct-head">
              <div>
                <h2 className="acct-title">🧾 감사 로그</h2>
                <p className="acct-desc">
                  누가 · 언제 · 어느 현장에서 무엇을 작성/수정/삭제했는지 기록입니다.{' '}
                  {isServerMode() ? (
                    <>
                      서버에 보관되며(수정·삭제 불가), 최근 {auditTotal.toLocaleString()}건을
                      표시합니다. 증빙용으로 CSV 내려받기가 가능합니다.
                    </>
                  ) : (
                    <>
                      최근 {auditTotal.toLocaleString()}건까지 보관하며, 증빙용으로 CSV 내려받기가
                      가능합니다.
                    </>
                  )}
                </p>
              </div>
              <div className="audit-head-actions">
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={handleAuditCsv}
                  disabled={auditLogs.length === 0}
                >
                  ⬇️ CSV 내려받기
                </button>
                <button
                  type="button"
                  className="btn btn-secondary audit-clear"
                  onClick={handleClearAudit}
                  disabled={!isOwner || isServerMode()}
                  title={
                    isServerMode()
                      ? '서버에 보관된 감사 로그는 삭제할 수 없습니다.'
                      : isOwner
                        ? ''
                        : '최고관리자만 삭제할 수 있습니다.'
                  }
                >
                  🗑️ 전체 삭제
                </button>
              </div>
            </div>

            {auditNotice && <div className="backup-notice is-ok">✅ {auditNotice}</div>}

            <div className="audit-filter">
              <label className="audit-field">
                <span>행위</span>
                <select
                  className="acct-input"
                  value={auditAction}
                  onChange={e => setAuditAction(e.target.value as AuditAction | '')}
                >
                  <option value="">전체</option>
                  <option value="login">로그인</option>
                  <option value="logout">로그아웃</option>
                  <option value="login-fail">로그인 실패</option>
                  <option value="create">작성</option>
                  <option value="update">수정</option>
                  <option value="delete">삭제</option>
                  <option value="export">내보내기</option>
                  <option value="restore">복원</option>
                  <option value="account">계정</option>
                </select>
              </label>
              <label className="audit-field">
                <span>영역</span>
                <select
                  className="acct-input"
                  value={auditArea}
                  onChange={e => setAuditArea(e.target.value)}
                >
                  <option value="">전체</option>
                  {auditAreas().map(area => (
                    <option key={area} value={area}>
                      {area}
                    </option>
                  ))}
                </select>
              </label>
              <label className="audit-field is-wide">
                <span>검색</span>
                <input
                  type="text"
                  className="acct-input"
                  placeholder="성명 · 아이디 · 현장 · 내용"
                  value={auditQuery}
                  onChange={e => setAuditQuery(e.target.value)}
                />
              </label>
            </div>

            <div className="audit-table-wrap">
              <table className="audit-table">
                <thead>
                  <tr>
                    <th>일시</th>
                    <th>행위</th>
                    <th>영역</th>
                    <th>내용</th>
                    <th>성명 (아이디)</th>
                    <th>현장</th>
                  </tr>
                </thead>
                <tbody>
                  {auditLogs.length === 0 && (
                    <tr>
                      <td colSpan={6} className="acct-empty">
                        기록이 없습니다.
                      </td>
                    </tr>
                  )}
                  {auditLogs.map(log => (
                    <tr key={log.id}>
                      <td className="audit-time">{formatAuditTime(log.at)}</td>
                      <td>
                        <span className={`audit-badge tone-${auditActionTone(log.action)}`}>
                          {auditActionLabel(log.action)}
                        </span>
                      </td>
                      <td className="audit-area">{log.area}</td>
                      <td className="audit-summary">{log.summary}</td>
                      <td className="audit-actor">
                        {log.name || '-'}
                        <em>({log.username || '비로그인'})</em>
                      </td>
                      <td className="audit-site">{log.siteName || '-'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {auditLogs.length >= 500 && (
              <p className="acct-hint">
                최근 500건만 표시합니다. 전체 기록은 CSV로 내려받아 확인하세요.
              </p>
            )}
          </div>
        )}

        {/* Backup / Restore Tab */}
        {activeTab === 'backup' && (
          <div className="content-section">
            <div className="backup-warning">
              <span className="backup-warning-icon">⚠️</span>
              <div>
                <strong>이 시스템은 서버 없이 브라우저에만 자료를 저장합니다.</strong>
                <p>
                  브라우저 캐시 정리 · 시크릿 모드 종료 · PC 교체 시 모든 현장 자료가 사라집니다.
                  중요한 작업 전에는 반드시 백업 파일을 내려받아 보관하세요.
                </p>
              </div>
            </div>

            {backupMessage && <div className="backup-notice is-ok">✅ {backupMessage}</div>}
            {backupError && <div className="backup-notice is-error">⚠️ {backupError}</div>}

            {/* 전체 내보내기 (ZIP) — 설계서 §14.3 탈출 경로 */}
            <section className="backup-card zip-export-card">
              <header className="backup-card-head">
                <span className="backup-card-icon">🗜️</span>
                <div>
                  <h3>전체 내보내기 (ZIP)</h3>
                  <p>
                    자료 전체를 ZIP 파일 하나로 묶어 내려받습니다. 첨부 원본 · 서류 목록 ·
                    데이터 · 무결성 대조표(manifest)가 함께 들어갑니다.
                  </p>
                </div>
              </header>

              <ul className="backup-source-list">
                <li>documents/ — 첨부 원본 (현장문서 · 본사게시판 · 안전인력)</li>
                <li>data/ — 현장·계정·감사로그 등 원본 JSON</li>
                <li>manifest.json — 파일별 SHA-256 · CRC32 · 크기 (이전 후 대조용)</li>
              </ul>

              {zipMessage && <div className="backup-notice is-ok">✅ {zipMessage}</div>}
              {zipError && <div className="backup-notice is-error">⚠️ {zipError}</div>}

              {zipBusy && zipProgress && (
                <div className="zip-progress" role="status" aria-live="polite">
                  <div className="zip-progress-label">{zipProgress.message}</div>
                  <div className="zip-progress-track">
                    <div
                      className="zip-progress-bar"
                      style={{
                        width: `${Math.min(
                          100,
                          Math.round((zipProgress.done / Math.max(1, zipProgress.total)) * 100),
                        )}%`,
                      }}
                    />
                  </div>
                </div>
              )}

              <button
                className="btn btn-primary backup-btn"
                onClick={handleZipExport}
                disabled={zipBusy || !zipExportSupported()}
              >
                {zipBusy ? 'ZIP 만드는 중…' : '🗜️ 전체 내보내기 (ZIP)'}
              </button>
              <p className="backup-hint">
                ZIP 은 브라우저에서 만들어 이 PC 에 바로 저장됩니다. 서버에는 남지 않습니다.
                {!zipExportSupported() && ' (이 브라우저에서는 사용할 수 없습니다)'}
              </p>
            </section>

            <div className="backup-grid">
              {/* 내보내기 */}
              <section className="backup-card">
                <header className="backup-card-head">
                  <span className="backup-card-icon">⬇️</span>
                  <div>
                    <h3>백업 파일 내려받기</h3>
                    <p>전체 데이터를 JSON 파일 하나로 저장합니다.</p>
                  </div>
                </header>

                <div className="backup-groups">
                  {BACKUP_GROUPS.map(group => {
                    const items = BACKUP_DATA_KEYS.filter(d => d.group === group);
                    if (items.length === 0) return null;
                    return (
                      <div key={group} className="backup-group">
                        <h4 className="backup-group-title">{group}</h4>
                        <ul className="backup-key-list">
                          {items.map(({ key, label }) => (
                            <li key={key}>{label}</li>
                          ))}
                        </ul>
                      </div>
                    );
                  })}
                </div>

                <label className="backup-check">
                  <input
                    type="checkbox"
                    checked={backupIncludeFiles}
                    onChange={e => setBackupIncludeFiles(e.target.checked)}
                  />
                  <span>
                    첨부파일 본문 포함 <em>(아래 3곳 모두 · 용량이 커질 수 있음)</em>
                  </span>
                </label>

                <ul className="backup-source-list">
                  {FILE_SOURCES.map(src => (
                    <li key={src.id} className={backupIncludeFiles ? '' : 'is-off'}>
                      <span className="backup-source-dot" aria-hidden="true" />
                      {src.label}
                    </li>
                  ))}
                </ul>

                <button
                  className="btn btn-primary backup-btn"
                  onClick={handleBackupDownload}
                  disabled={backupBusy}
                >
                  {backupBusy ? '만드는 중…' : '⬇️ 백업 파일 저장'}
                </button>
                <p className="backup-hint">파일명: {buildBackupFileName()}</p>
              </section>

              {/* 가져오기 */}
              <section className="backup-card">
                <header className="backup-card-head">
                  <span className="backup-card-icon">⬆️</span>
                  <div>
                    <h3>백업 파일로 복원</h3>
                    <p>이전에 내려받은 JSON 파일을 불러옵니다.</p>
                  </div>
                </header>

                <div className="backup-mode">
                  <label className={`backup-radio ${restoreMode === 'merge' ? 'is-on' : ''}`}>
                    <input
                      type="radio"
                      name="restoreMode"
                      checked={restoreMode === 'merge'}
                      onChange={() => setRestoreMode('merge')}
                    />
                    <span>
                      <strong>병합</strong>
                      <em>기존 자료를 유지하고 백업에만 있는 항목을 추가</em>
                    </span>
                  </label>
                  <label className={`backup-radio ${restoreMode === 'replace' ? 'is-on' : ''}`}>
                    <input
                      type="radio"
                      name="restoreMode"
                      checked={restoreMode === 'replace'}
                      onChange={() => setRestoreMode('replace')}
                    />
                    <span>
                      <strong>덮어쓰기</strong>
                      <em>백업 시점 상태로 완전히 되돌림 (현재 자료 삭제)</em>
                    </span>
                  </label>
                </div>

                <label className="backup-file-pick">
                  <input
                    type="file"
                    accept="application/json,.json"
                    onChange={handleBackupFilePick}
                  />
                  <span>📂 백업 파일 선택</span>
                </label>

                <p className="backup-hint">파일을 선택하면 복원 전에 내용을 먼저 확인합니다.</p>
              </section>
            </div>

            {/* 복원 확인 */}
            {pendingRestore && (
              <div className="backup-confirm">
                <h3>복원할 내용을 확인하세요</h3>
                <dl className="backup-confirm-meta">
                  <div>
                    <dt>파일</dt>
                    <dd>{pendingRestore.fileName}</dd>
                  </div>
                  <div>
                    <dt>백업 시점</dt>
                    <dd>{formatBackupDate(pendingRestore.summary.createdAt)}</dd>
                  </div>
                  <div>
                    <dt>첨부파일</dt>
                    <dd>
                      {pendingRestore.summary.includeFiles
                        ? `${pendingRestore.summary.fileCount}개 (${formatBytes(pendingRestore.summary.fileBytes)})`
                        : '포함되지 않음'}
                    </dd>
                  </div>
                  <div>
                    <dt>복원 방식</dt>
                    <dd>
                      {restoreMode === 'replace'
                        ? '덮어쓰기 (현재 자료 삭제)'
                        : '병합 (기존 자료 유지)'}
                    </dd>
                  </div>
                </dl>

                <div className="backup-confirm-counts">
                  {pendingRestore.summary.counts.length === 0 ? (
                    <p className="backup-hint">백업 파일에 저장된 항목이 없습니다.</p>
                  ) : (
                    pendingRestore.summary.counts.map(c => (
                      <span key={c.label} className="backup-count-chip">
                        {c.label} <strong>{c.count}</strong>
                      </span>
                    ))
                  )}
                </div>

                {pendingRestore.summary.fileCount > 0 && (
                  <div className="backup-source-breakdown">
                    {pendingRestore.summary.sources
                      .filter(s => s.count > 0)
                      .map(s => (
                        <span key={s.id} className="backup-source-chip">
                          {s.label} <strong>{s.count}개</strong> {formatBytes(s.bytes)}
                        </span>
                      ))}
                  </div>
                )}

                {restoreMode === 'replace' && (
                  <p className="backup-confirm-danger">
                    ⚠️ 덮어쓰기를 선택했습니다. 현재 저장된 자료가 백업 시점으로 대체되며 되돌릴 수
                    없습니다.
                  </p>
                )}

                <div className="backup-confirm-actions">
                  <button
                    className="btn btn-secondary btn-sm"
                    onClick={() => setPendingRestore(null)}
                    disabled={backupBusy}
                  >
                    취소
                  </button>
                  <button
                    className={`btn btn-sm ${restoreMode === 'replace' ? 'btn-delete' : 'btn-primary'}`}
                    onClick={confirmRestore}
                    disabled={backupBusy}
                  >
                    {backupBusy
                      ? '복원 중…'
                      : restoreMode === 'replace'
                        ? '덮어쓰기 실행'
                        : '병합 복원 실행'}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Completed Sites Tab */}
        {activeTab === 'completed' && (
          <div className="content-section">
            {completedSites.length === 0 ? (
              <div className="empty-state">
                <div className="empty-icon">📦</div>
                <p>준공된 현장이 없습니다.</p>
              </div>
            ) : (
              <div className="sites-management-list">
                {completedSites.map(site => (
                  <div key={site.id} className="site-management-card completed-site-card">
                    <div className="site-management-header">
                      <div>
                        <h3>{site.name}</h3>
                        <p className="site-meta">📍 {site.location}</p>
                        {site.completedAt && (
                          <p className="completed-date">
                            ✅ 준공일: {formatDate(site.completedAt)}
                          </p>
                        )}
                      </div>
                      <span className="badge badge-completed">준공</span>
                    </div>

                    <div className="site-management-actions">
                      <button
                        className="btn btn-sm btn-primary"
                        onClick={() => handleRestoreSite(site.id, site.name)}
                        title="복원"
                      >
                        🔄 복원
                      </button>
                      <button
                        className="btn btn-sm btn-delete"
                        onClick={() => handleDeleteCompletedSite(site.id, site.name)}
                        title="영구 삭제"
                      >
                        🗑️ 영구 삭제
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Completion Modal */}
        {showCompletionModal && (
          <div className="modal-overlay" onClick={closeCompletionModal}>
            <div className="modal-content" onClick={e => e.stopPropagation()}>
              <div className="modal-header">
                <h2>
                  {completionData.type === 'suggestion' ? '건의사항 완료 처리' : '작업 재개 승인'}
                </h2>
                <button className="modal-close" onClick={closeCompletionModal}>
                  ✕
                </button>
              </div>

              <div className="modal-body">
                <div className="form-group">
                  <label htmlFor="response">
                    {completionData.type === 'suggestion' ? '처리 내용 *' : '조치 내용 *'}
                  </label>
                  <textarea
                    id="response"
                    value={completionData.response}
                    onChange={e =>
                      setCompletionData(prev => ({ ...prev, response: e.target.value }))
                    }
                    placeholder={
                      completionData.type === 'suggestion'
                        ? '건의사항에 대한 처리 내용을 입력하세요'
                        : '위험 요소 제거 및 조치 내용을 입력하세요'
                    }
                    rows={6}
                    required
                  />
                </div>

                <div className="form-group">
                  <label htmlFor="completionImages">
                    {completionData.type === 'suggestion' ? '처리 사진' : '조치 사진'} (선택, 최대
                    5개)
                  </label>
                  <div className="image-upload-container">
                    <label htmlFor="completionImageInput" className="image-upload-button">
                      <span className="upload-icon">📷</span>
                      <span>사진 추가하기</span>
                      <span className="upload-hint">JPG, PNG (최대 5MB)</span>
                    </label>
                    <input
                      type="file"
                      id="completionImageInput"
                      accept="image/*"
                      multiple
                      onChange={handleImageUpload}
                      style={{ display: 'none' }}
                      disabled={uploading || completionData.images.length >= 5}
                    />
                    {uploading && <div className="uploading-text">업로드 중...</div>}
                  </div>

                  {completionData.images.length > 0 && (
                    <div className="image-preview-grid">
                      {completionData.images.map((img, index) => (
                        <div key={index} className="image-preview-item">
                          <img src={img} alt={`미리보기 ${index + 1}`} />
                          <button
                            type="button"
                            className="image-remove-button"
                            onClick={() => removeImage(index)}
                            title="삭제"
                          >
                            ✕
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="completion-date-info">
                  <span>처리 날짜: {new Date().toLocaleString('ko-KR')}</span>
                </div>
              </div>

              <div className="modal-actions">
                <button className="btn btn-secondary" onClick={closeCompletionModal}>
                  취소
                </button>
                <button
                  className="btn btn-primary"
                  onClick={handleCompletion}
                  disabled={uploading || !completionData.response.trim()}
                >
                  완료 처리
                </button>
              </div>
            </div>
          </div>
        )}

        {/* 현장 목록 일회성 정비 (미리보기 → 실행) */}
        {siteMigrationOpen && siteMigration && (
          <div className="modal-overlay" onClick={() => setSiteMigrationOpen(false)}>
            <div className="modal-content site-migrate-modal" onClick={e => e.stopPropagation()}>
              <div className="modal-header">
                <h2>🧩 현장 목록 정비 (일회성)</h2>
                <button className="modal-close" onClick={() => setSiteMigrationOpen(false)}>
                  ✕
                </button>
              </div>

              <div className="modal-body">
                <p className="site-migrate-lead">
                  예전에는 기본 현장이 10곳이었고, 지금 표준은 <strong>16곳</strong>(운영 13 ·
                  준공 3)입니다. 이 PC 의 저장값은 <strong>자동으로 바뀌지 않습니다.</strong>
                </p>

                <div className="site-migrate-summary">
                  <div>
                    <span className="site-migrate-label">현재</span>
                    <strong>
                      운영 {siteMigration.current.active} · 준공 {siteMigration.current.completed}
                    </strong>
                  </div>
                  <span className="site-migrate-arrow">→</span>
                  <div>
                    <span className="site-migrate-label">정비 후</span>
                    <strong>
                      운영 {siteMigration.after.active} · 준공 {siteMigration.after.completed}
                    </strong>
                  </div>
                </div>

                {siteMigration.changes.length === 0 ? (
                  <div className="backup-notice is-ok">
                    ✅ 빠진 현장이나 상태가 어긋난 현장이 없습니다.
                  </div>
                ) : (
                  <>
                    <h3 className="site-migrate-subtitle">
                      바뀌는 항목 {siteMigration.changes.length}건
                    </h3>
                    <ul className="site-migrate-list">
                      {siteMigration.changes.map(change => (
                        <li key={`${change.kind}-${change.id}`}>
                          <span className={`site-migrate-kind ${change.kind}`}>
                            {change.kind === 'add-active' && '운영 추가'}
                            {change.kind === 'add-completed' && '준공 추가'}
                            {change.kind === 'move-to-completed' && '준공 이동'}
                            {change.kind === 'rename' && '이름 정정'}
                          </span>
                          <span className="site-migrate-desc">
                            {change.kind === 'rename' && change.before ? (
                              <>
                                {change.before} → <strong>{change.after}</strong>
                              </>
                            ) : (
                              change.label
                            )}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </>
                )}

                {siteMigration.renameAvailable.length > 0 && (
                  <div className="site-migrate-rename">
                    <strong>이름 표기만 다른 현장 {siteMigration.renameAvailable.length}곳</strong>
                    <p>
                      기본 정비에서는 <strong>건드리지 않습니다.</strong> 필요하면 아래 「이름까지
                      정정」으로 함께 맞출 수 있습니다.
                    </p>
                    <ul>
                      {siteMigration.renameAvailable.map(item => (
                        <li key={item.id}>
                          {item.id}. {item.before} → <strong>{item.after}</strong>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {siteMigration.unknown.length > 0 && (
                  <div className="site-migrate-unknown">
                    <strong>표준 목록에 없는 현장 {siteMigration.unknown.length}곳</strong>
                    <p>아래 현장은 그대로 둡니다. (지우거나 이름을 바꾸지 않습니다)</p>
                    <ul>
                      {siteMigration.unknown.map(item => (
                        <li key={item.id}>
                          {item.id}. {item.name}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                <div className="site-migrate-caution">
                  <strong>안전 원칙</strong>
                  <ul>
                    <li>기존 현장은 지우지 않습니다.</li>
                    <li>이미 쓰고 있는 번호는 건드리지 않습니다.</li>
                    <li>실행 결과는 감사 로그에 남습니다.</li>
                  </ul>
                </div>
              </div>

              <div className="modal-actions">
                <button className="btn btn-secondary" onClick={() => setSiteMigrationOpen(false)}>
                  취소
                </button>
                <button
                  className="btn btn-secondary"
                  onClick={() => handleApplySiteMigration(true)}
                  disabled={
                    siteMigration.changes.length === 0 &&
                    siteMigration.renameAvailable.length === 0
                  }
                  title="빠진 현장을 채우고 이름 표기까지 표준으로 맞춥니다."
                >
                  빠진 현장 + 이름 정정
                </button>
                <button
                  className="btn btn-primary"
                  onClick={() => handleApplySiteMigration(false)}
                  disabled={siteMigration.changes.length === 0}
                >
                  빠진 현장만 채우기
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Site Modal */}
        {showSiteModal && (
          <div className="modal-overlay" onClick={closeSiteModal}>
            <div className="modal-content" onClick={e => e.stopPropagation()}>
              <div className="modal-header">
                <h2>{editingSite ? '현장 수정' : '새 현장 추가'}</h2>
                <button className="modal-close" onClick={closeSiteModal}>
                  ✕
                </button>
              </div>

              <form className="modal-body" onSubmit={handleSiteSubmit}>
                <div className="form-group">
                  <label htmlFor="siteName">현장명 *</label>
                  <input
                    type="text"
                    id="siteName"
                    value={siteFormData.name}
                    onChange={e => setSiteFormData(prev => ({ ...prev, name: e.target.value }))}
                    placeholder="예: 용인시 에코타운 조성 민자사업 현장"
                    required
                  />
                </div>

                <div className="form-group">
                  <label htmlFor="siteLocation">위치 *</label>
                  <input
                    type="text"
                    id="siteLocation"
                    value={siteFormData.location}
                    onChange={e => setSiteFormData(prev => ({ ...prev, location: e.target.value }))}
                    placeholder="예: 용인시"
                    required
                  />
                </div>

                <div className="form-group">
                  <label htmlFor="siteStatus">상태 *</label>
                  <select
                    id="siteStatus"
                    value={siteFormData.status}
                    onChange={e =>
                      setSiteFormData(prev => ({
                        ...prev,
                        status: e.target.value as 'active' | 'inactive',
                      }))
                    }
                  >
                    <option value="active">운영중</option>
                    <option value="inactive">중단</option>
                  </select>
                </div>

                <div className="modal-actions">
                  <button type="button" className="btn btn-secondary" onClick={closeSiteModal}>
                    취소
                  </button>
                  <button type="submit" className="btn btn-primary">
                    {editingSite ? '수정하기' : '추가하기'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* 사고보고서 출력 (A4) */}
        {reportCase &&
          (getCaseKind(reportCase) === '질병' ? (
            <DiseaseOpinionReport accident={reportCase} onClose={() => setReportCase(null)} />
          ) : (
            <AccidentReport accident={reportCase} onClose={() => setReportCase(null)} />
          ))}

        {/* 경향분석 · 경영자 검토 · 대책 이행 입력 */}
        {reviewCase && (
          <AccidentReviewDialog
            accident={reviewCase}
            onClose={() => setReviewCase(null)}
            onSaved={loadData}
          />
        )}

        {/* 경영자검토 보고서 (A4) */}
        {reviewReport && (
          <AccidentReviewReport
            cases={reviewReport.cases}
            periodLabel={reviewReport.periodLabel}
            onClose={() => setReviewReport(null)}
          />
        )}
      </div>
    </div>
  );
};

export default AdminPage;
