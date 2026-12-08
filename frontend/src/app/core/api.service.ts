import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, map } from 'rxjs';
import {
  ApiResponse, ImportResult, AttackBoard, AttackJob, AttackState, EnqueueResult, ReadyProposal, CopilotReply, Dossier, GraphEdge, GraphNode, GraphStats, JobGraph, Niche, TerrainRow, EventType, Evidence, EvidenceDraft, FollowupDue, Funnel, Gap, Item, ItemEvent,
  ItemFilters, ItemStatus, Profile, ProfileAudit, Proposal, Retro, SourceInfo, Stats,
} from '../domain/types';

@Injectable({ providedIn: 'root' })
export class ApiService {
  private readonly http = inject(HttpClient);
  private readonly base = '/api';

  private get<T>(path: string, params?: HttpParams) {
    return this.http.get<ApiResponse<T>>(`${this.base}/${path}`, { params }).pipe(map((r) => r.data as T));
  }
  private post<T>(path: string, body: unknown = {}, params?: HttpParams) {
    return this.http.post<ApiResponse<T>>(`${this.base}/${path}`, body, { params }).pipe(map((r) => r.data as T));
  }
  private patch<T>(path: string, body: unknown) {
    return this.http.patch<ApiResponse<T>>(`${this.base}/${path}`, body).pipe(map((r) => r.data as T));
  }

  // ---------- itens ----------
  items(f: ItemFilters): Observable<{ items: Item[]; total: number }> {
    let params = new HttpParams();
    for (const [k, v] of Object.entries(f)) {
      if (v !== undefined && v !== null && v !== '' && v !== 0) params = params.set(k, String(v));
    }
    return this.http
      .get<ApiResponse<Item[]>>(`${this.base}/items`, { params })
      .pipe(map((r) => ({ items: r.data ?? [], total: r.meta?.total ?? 0 })));
  }

  update(id: string, patch: { status?: ItemStatus; notes?: string }) {
    return this.patch<Item>(`items/${id}`, patch);
  }

  stats() {
    return this.get<Stats>('stats');
  }

  sources() {
    return this.get<SourceInfo[]>('sources');
  }

  /** Dispara a coleta sem esperar; o progresso vem de stats().running. */
  collect(source?: string) {
    return this.post<{ started: boolean }>('collect', {}, new HttpParams({ fromObject: source ? { source } : {} }));
  }

  /** Coleta assistida: página de listagem vinda do navegador (favorito → /importar). */
  importPage(url: string, html: string) {
    return this.post<ImportResult>('sources/import', { url, html });
  }

  rescore() {
    return this.post<{ rescored: number }>('rescore');
  }

  // ---------- agentes ----------
  dossier(id: string) {
    return this.get<Dossier>(`items/${id}/dossier`);
  }

  attack(id: string, force = false) {
    return this.post<AttackState>(`items/${id}/attack`, {}, new HttpParams({ fromObject: force ? { force: 'true' } : {} }));
  }

  // ---------- esteira ----------
  board(hours = 24) {
    return this.get<AttackBoard>('attacks', new HttpParams({ fromObject: { hours } }));
  }

  enqueue(ids: string[], force = false) {
    return this.post<EnqueueResult>('attacks', { ids, force });
  }

  cancelAttack(jobId: number) {
    return this.post<AttackJob>(`attacks/${jobId}/cancel`);
  }

  retryAttack(jobId: number) {
    return this.post<EnqueueResult>(`attacks/${jobId}/retry`);
  }

  cancelQueued() {
    return this.post<{ cancelled: number }>('attacks/cancel-queued');
  }

  clearFinished() {
    return this.http.delete<ApiResponse<{ removed: number }>>(`${this.base}/attacks/finished`).pipe(map((r) => r.data!));
  }

  readyProposals() {
    return this.get<ReadyProposal[]>('proposals/ready');
  }

  importJob(body: { url?: string; text?: string; title?: string; source?: string }) {
    return this.post<Item>('items/import', body);
  }

  addEvent(id: string, type: EventType, note?: string) {
    return this.post<ItemEvent>(`items/${id}/events`, { type, note });
  }

  followup(id: string) {
    return this.post<{ mensagem: string }>(`items/${id}/followup`);
  }

  updateProposal(id: number, patch: Partial<Pick<Proposal, 'text' | 'price' | 'timeline' | 'status'>>) {
    return this.patch<Proposal>(`proposals/${id}`, patch);
  }

  markSent(id: number) {
    return this.post<Proposal>(`proposals/${id}/sent`);
  }

  funnel() {
    return this.get<Funnel & { followupsDue: FollowupDue[]; retro: Retro | null }>('funnel');
  }

  retro() {
    return this.post<Retro>('retro');
  }

  digest() {
    return this.post<{ text: string }>('digest');
  }

  // ---------- perfil e arsenal ----------
  profile() {
    return this.get<{ profile: Profile; audits: Record<string, ProfileAudit | null> }>('profile');
  }

  saveProfile(p: Partial<Profile>) {
    return this.http.put<ApiResponse<Profile>>(`${this.base}/profile`, p).pipe(map((r) => r.data!));
  }

  auditProfile(platform: string) {
    return this.post<ProfileAudit>('profile/audit', { platform });
  }

  evidence() {
    return this.get<Evidence[]>('evidence');
  }

  saveEvidence(e: Partial<Evidence>) {
    return e.id ? this.patch<Evidence>(`evidence/${e.id}`, e) : this.post<Evidence>('evidence', e);
  }

  deleteEvidence(id: number) {
    return this.http.delete<ApiResponse<unknown>>(`${this.base}/evidence/${id}`);
  }

  draftEvidence(notes: string) {
    return this.post<EvidenceDraft>('evidence/draft', { notes });
  }

  gaps() {
    return this.get<Gap[]>('evidence/gaps');
  }

  // ---------- grafo de conhecimento ----------
  graphStats() {
    return this.get<GraphStats>('graph/stats');
  }

  terrain(days = 60) {
    return this.get<TerrainRow[]>('graph/terrain', new HttpParams({ fromObject: { days } }));
  }

  niches() {
    return this.get<Niche[]>('graph/niches');
  }

  graphOverview(limit = 28) {
    return this.get<{ nodes: GraphNode[]; edges: GraphEdge[] }>('graph/overview', new HttpParams({ fromObject: { limit } }));
  }

  jobGraph(id: string) {
    return this.get<JobGraph>(`graph/items/${id}`);
  }

  // ---------- copiloto ----------
  copilot(message: string, threadId?: string) {
    return this.post<CopilotReply>('copilot', { message, threadId });
  }
}

/** Extrai a mensagem de erro que o Nest devolve. */
export const errMsg = (e: any, fb = 'Algo deu errado. Veja o terminal do backend.') =>
  e?.status === 0 || e?.status === 504 ? 'A API não respondeu. O backend está rodando?' : e?.error?.message ?? fb;
