/**
 * Author: Mark Dyer (@MarkDyer, 2025)
 * Date: 2025-01-24
 * Version: 0.4.38
 */
import { Injectable, signal } from '@angular/core';

@Injectable({
  providedIn: 'root'
})
export class LocalizationService {
  private dictionary = signal<any>({});
  isLoaded = signal(false);

  async loadLanguage(lang: string = 'en'): Promise<void> {
    try {
      const response = await fetch(`src/app/assets/i18n/${lang}.json.txt`);
      if (!response.ok) throw new Error(`Could not load language: ${lang}`);
      const data = await response.json();
      this.dictionary.set(data);
      this.isLoaded.set(true);
    } catch (error) {
      console.error('LocalizationService: Error loading language file', error);
      this.isLoaded.set(true);
    }
  }

  translate(key: string): string {
    const parts = key.split('.');
    let current = this.dictionary();
    
    for (const part of parts) {
      if (current && current[part]) {
        current = current[part];
      } else {
        return key;
      }
    }
    
    return typeof current === 'string' ? current : key;
  }
}
