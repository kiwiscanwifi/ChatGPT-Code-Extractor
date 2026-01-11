/**
 * Author: Mark Dyer (@MarkDyer, 2025)
 * Date: 2025-01-24
 * Version: 0.4.38
 */
import { Injectable, signal } from '@angular/core';

export interface AppSettings {
  language_map: Record<string, string>;
  default_extension: string;
}

@Injectable({
  providedIn: 'root'
})
export class ConfigService {
  private settings = signal<AppSettings | null>(null);
  isLoaded = signal(false);

  async loadConfig(): Promise<void> {
    try {
      const response = await fetch('src/app/assets/config/app-settings.json.txt');
      if (!response.ok) throw new Error('Failed to load settings');
      const data = await response.json();
      this.settings.set(data);
      this.isLoaded.set(true);
    } catch (error) {
      console.error('ConfigService: Error loading configuration', error);
      this.settings.set({
        language_map: { 'javascript': 'js', 'typescript': 'ts', 'python': 'py' },
        default_extension: 'txt'
      });
      this.isLoaded.set(true);
    }
  }

  getExtension(language: string): string {
    const config = this.settings();
    if (!config) return 'txt';
    return config.language_map[language.toLowerCase()] || config.default_extension;
  }
}
