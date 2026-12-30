import { Component, inject } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';

interface StatCard {
  label: string;
  value: string;
}

@Component({
  selector: 'app-dashboard',
  imports: [RouterLink],
  templateUrl: './dashboard.component.html',
  styleUrl: './dashboard.component.css',
})
export class DashboardComponent {
  private readonly route = inject(ActivatedRoute);

  // Set by the invitation flow after a successful acceptance.
  protected readonly joinedOrganization = this.route.snapshot.queryParamMap.get('joined');
  protected readonly joinedOrganizationId = this.route.snapshot.queryParamMap.get('organizationId');

  protected readonly stats: StatCard[] = [
    { label: 'Total Projects', value: '12' },
    { label: 'Active Members', value: '8' },
    { label: 'Pending Tasks', value: '5' },
  ];
}
