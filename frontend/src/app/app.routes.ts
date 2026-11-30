import { Routes } from '@angular/router';

export const routes: Routes = [
  { path: '', loadComponent: () => import('./features/dashboard/dashboard').then((m) => m.Dashboard), title: 'searchFreela · Painel' },
  { path: 'fontes', loadComponent: () => import('./features/sources/sources').then((m) => m.Sources), title: 'searchFreela · Fontes' },
  { path: '**', redirectTo: '' },
];
