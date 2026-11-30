import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, map } from 'rxjs';
import { ApiResponse, CollectSummary, Item, ItemFilters, ItemStatus, SourceInfo, Stats } from '../domain/types';

@Injectable({ providedIn: 'root' })
export class ApiService {
  private readonly http = inject(HttpClient);
  private readonly base = '/api';

  items(f: ItemFilters): Observable<{ items: Item[]; total: number }> {
    let params = new HttpParams();
    for (const [k, v] of Object.entries(f)) {
      if (v !== undefined && v !== null && v !== '' && v !== 0) params = params.set(k, String(v));
    }
    return this.http
      .get<ApiResponse<Item[]>>(`${this.base}/items`, { params })
      .pipe(map((r) => ({ items: r.data ?? [], total: r.meta?.total ?? 0 })));
  }

  update(id: string, patch: { status?: ItemStatus; notes?: string }): Observable<Item> {
    return this.http.patch<ApiResponse<Item>>(`${this.base}/items/${id}`, patch).pipe(map((r) => r.data!));
  }

  evaluate(id: string): Observable<Item> {
    return this.http.post<ApiResponse<Item>>(`${this.base}/items/${id}/evaluate`, {}).pipe(map((r) => r.data!));
  }

  stats(): Observable<Stats> {
    return this.http.get<ApiResponse<Stats>>(`${this.base}/stats`).pipe(map((r) => r.data!));
  }

  sources(): Observable<SourceInfo[]> {
    return this.http.get<ApiResponse<SourceInfo[]>>(`${this.base}/sources`).pipe(map((r) => r.data ?? []));
  }

  collect(source?: string): Observable<CollectSummary> {
    const params = new HttpParams({ fromObject: { wait: 'true', ...(source ? { source } : {}) } });
    return this.http.post<ApiResponse<CollectSummary>>(`${this.base}/collect`, {}, { params }).pipe(map((r) => r.data!));
  }

  rescore(): Observable<{ rescored: number }> {
    return this.http.post<ApiResponse<{ rescored: number }>>(`${this.base}/rescore`, {}).pipe(map((r) => r.data!));
  }
}
