import { Routes } from '@angular/router';
import { DashboardLayoutComponent } from './layout/dashboard-layout/dashboard-layout.component';
import { DashboardComponent } from './pages/dashboard/dashboard.component';
import { ProjectsComponent } from './pages/projects/projects.component';
import { SettingsComponent } from './pages/settings/settings.component';
import { LoginComponent } from './pages/login/login.component';
import { RegisterComponent } from './pages/register/register.component';
import { ForgotPasswordComponent } from './pages/forgot-password/forgot-password.component';
import { ResetPasswordComponent } from './pages/reset-password/reset-password.component';
import { AcceptInvitationComponent } from './pages/accept-invitation/accept-invitation.component';
import { authGuard } from './guards/auth.guard';
import { authRedirectGuard } from './guards/auth-redirect.guard';
import { guestGuard } from './guards/guest.guard';

export const routes: Routes = [
  { path: 'login', component: LoginComponent, canActivate: [authRedirectGuard], title: 'Sign in · WorkSphere' },
  { path: 'register', component: RegisterComponent, canActivate: [authRedirectGuard], title: 'Create account · WorkSphere' },
  { path: 'forgot-password', component: ForgotPasswordComponent, canActivate: [guestGuard], title: 'Reset password · WorkSphere' },
  { path: 'reset-password', component: ResetPasswordComponent, canActivate: [guestGuard], title: 'Reset password · WorkSphere' },
  { path: 'accept-invitation', component: AcceptInvitationComponent, title: 'Invitation · WorkSphere' },
  {
    path: 'onboarding',
    canActivate: [authGuard],
    loadComponent: () =>
      import('./pages/onboarding/onboarding.component').then((m) => m.OnboardingComponent),
    title: 'Create workspace · WorkSphere',
  },
  {
    path: '',
    component: DashboardLayoutComponent,
    canActivate: [authGuard],
    children: [
      { path: '', redirectTo: 'dashboard', pathMatch: 'full' },
      { path: 'dashboard', component: DashboardComponent, data: { title: 'Overview' }, title: 'Overview · WorkSphere' },
      {
        path: 'members',
        loadComponent: () =>
          import('./pages/members/members.component').then((m) => m.MembersComponent),
        data: { title: 'Members' },
        title: 'Members · WorkSphere',
      },
      {
        path: 'invitations',
        loadComponent: () =>
          import('./pages/invitations/invitations.component').then((m) => m.InvitationsComponent),
        data: { title: 'Invitations' },
        title: 'Invitations · WorkSphere',
      },
      // Unfinished placeholders: reachable by URL, hidden from navigation.
      { path: 'projects', component: ProjectsComponent, data: { title: 'Projects' } },
      { path: 'settings', component: SettingsComponent, data: { title: 'Settings' } },
    ],
  },
  { path: '**', redirectTo: 'dashboard' },
];
