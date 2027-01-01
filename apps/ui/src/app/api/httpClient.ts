import { Injectable } from '@angular/core';
import { HttpClient, HttpHeaders } from '@angular/common/http';
import { environment } from '../../environments/environment';

@Injectable({
  providedIn: 'root',
})
export class HttpClientService {

  private readonly baseUrl = environment.apiBaseUrl;

  private readonly options = {
    withCredentials: true,
  };

  constructor(private http: HttpClient) {}

  get<T>(url: string, baseUrl: string = this.baseUrl) {
    return this.http.get<T>(
      `${baseUrl}${url}`,
      this.options,
    );
  }

  post<T>(url: string, body: any, baseUrl: string = this.baseUrl, headers?: Record<string, string>) {
    return this.http.post<T>(
      `${baseUrl}${url}`,
      body,
      headers ? { ...this.options, headers: new HttpHeaders(headers) } : this.options,
    );
  }

  put<T>(url: string, body: any, baseUrl: string = this.baseUrl) {
    return this.http.put<T>(
      `${baseUrl}${url}`,
      body,
      this.options,
    );
  }

  delete<T>(url: string, baseUrl: string = this.baseUrl) {
    return this.http.delete<T>(
      `${baseUrl}${url}`,
      this.options,
    );
  }
}
