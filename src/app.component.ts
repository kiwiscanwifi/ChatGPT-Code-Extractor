/**
 * Author: Mark Dyer (@MarkDyer, 2025)
 * Date: 2025-01-24
 * Version: 0.4.38
 */
import { Component, ChangeDetectionStrategy, signal, WritableSignal, computed, effect, inject, OnInit } from '@angular/core';
import { ConfigService } from './app/core/services/config.service';
import { LocalizationService } from './app/core/services/localization.service';

// To use JSZip from CDN
declare var JSZip: any;

export type NumericOperator = '=' | '>' | '<' | 'between' | 'none';
export type ViewTab = 'code' | 'json' | 'raw';
export type SidebarTab = 'active' | 'trash' | 'registry' | 'rules' | 'settings';
export type Theme = 'dark' | 'light';
export type InfoTab = 'main' | 'usage' | 'formatting' | 'application' | 'rules';
export type DownloadSuffix = 'none' | 'timestamp' | 'file id';
export type RulesHelpTab = 'docs' | 'examples';

export interface ExtractedFile {
  id: number;
  filename: string;
  originalFilename: string; 
  content: string;
  originalJson: string;
  conversationContext: string; 
  language: string;
  extension: string;
  lineCount: number;
  charCount: number;
  version?: string; 
  deletedManually: boolean; 
  deletedByRule: boolean;
  deletionReason?: string; // Rule that caused deletion
}

interface ChatMessageNode {
  id: string;
  message?: {
    author: { role: string };
    create_time: number;
    content: {
      content_type: string;
      parts: any[];
    };
  };
  parent?: string;
  children: string[];
}

@Component({
  selector: 'app-root',
  templateUrl: './app.component.html',
  styleUrl: './app.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    'class': 'block min-h-screen',
    '[class.dark]': 'theme() === "dark"'
  }
})
export class AppComponent implements OnInit {
  private configService = inject(ConfigService);
  private localizationService = inject(LocalizationService);

  processing = signal(false);
  
  // Theme state
  theme = signal<Theme>(this.getInitialTheme());
  isTransitioning = signal(false);
  transitionTheme = signal<Theme | null>(null);
  
  // Info Hub state
  showInfoHub = signal(false);
  activeInfoTab = signal<InfoTab>('main');

  extractedFiles: WritableSignal<ExtractedFile[]> = signal([]);
  selectedFile: WritableSignal<ExtractedFile | null> = signal(null);
  error = signal<string | null>(null);
  isDragging = signal(false);
  copyButtonText = signal('');
  
  // Rules modal state
  showRulesHelp = signal(false);
  rulesHelpTab = signal<RulesHelpTab>('docs');

  // Settings
  rawBeforeCount = signal(10);
  rawAfterCount = signal(10);
  downloadSuffix = signal<DownloadSuffix>('none');
  
  // App is ready when both config and localization are loaded
  appReady = computed(() => this.configService.isLoaded() && this.localizationService.isLoaded());

  selectedForExport = signal<Set<number>>(new Set());

  activeTab = signal<ViewTab>('code');
  sidebarTab = signal<SidebarTab>('active');

  searchTerm = signal('');
  contentSearchTerm = signal('');
  versionSearchTerm = signal('');
  selectedExtensions = signal<Set<string>>(new Set());
  hideShortFiles = signal(false);
  showOnlyDuplicates = signal(false);

  filterOperator = signal<NumericOperator>('none');
  filterVal1 = signal<number | null>(null);
  filterVal2 = signal<number | null>(null);

  registryInput = signal('');
  
  // Rules System
  rulesInput = signal('FILENAME | HEADER\nVERSION | HEADER\nDELETE | LINES < 10\nDELETE | CHARS = 0\nDELETE | EXT txt');

  private rawConversations: any[] = [];

  constructor() {
    // Theme Persistence Effect
    effect(() => {
      const currentTheme = this.theme();
      try {
        localStorage.setItem('chatgpt_extractor_theme', currentTheme);
      } catch (e) {
        console.warn('Failed to save theme to localStorage', e);
      }
    });

    effect(() => {
      if (this.appReady()) {
        this.copyButtonText.set(this.t('BTNS.COPY'));
      }
    });

    effect(() => {
      if (this.rawConversations.length > 0) {
        const files = this.extractCodeFromConversations(this.rawConversations);
        this.extractedFiles.set(files);
        this.applyRules();
      }
    });
  }

  ngOnInit(): void {
    this.configService.loadConfig();
    this.localizationService.loadLanguage('en');
  }

  private getInitialTheme(): Theme {
    try {
      const stored = localStorage.getItem('chatgpt_extractor_theme') as Theme;
      if (stored === 'dark' || stored === 'light') return stored;
    } catch (e) {}

    if (typeof window !== 'undefined' && window.matchMedia) {
      const prefersLight = window.matchMedia('(prefers-color-scheme: light)').matches;
      return prefersLight ? 'light' : 'dark';
    }

    return 'dark';
  }

  t(key: string): string {
    return this.localizationService.translate(key);
  }

  toggleTheme(): void {
    const nextTheme: Theme = this.theme() === 'dark' ? 'light' : 'dark';
    this.transitionTheme.set(nextTheme);
    this.isTransitioning.set(true);
    
    setTimeout(() => {
      this.theme.set(nextTheme);
      setTimeout(() => {
        this.isTransitioning.set(false);
      }, 300);
    }, 450);
  }

  openInfoHub(): void {
    this.showInfoHub.set(true);
    this.activeInfoTab.set('main');
  }

  closeInfoHub(): void {
    this.showInfoHub.set(false);
  }

  setInfoTab(tab: InfoTab): void {
    this.activeInfoTab.set(tab);
  }

  toggleRulesHelp(): void {
    this.showRulesHelp.update(v => !v);
    if (this.showRulesHelp()) {
      this.rulesHelpTab.set('docs');
    }
  }

  setRulesHelpTab(tab: RulesHelpTab): void {
    this.rulesHelpTab.set(tab);
  }

  isDeleted(f: ExtractedFile): boolean {
    return f.deletedManually || f.deletedByRule;
  }

  private matchesFileFilters(file: ExtractedFile, currentTab: SidebarTab, duplicates: Set<string>): boolean {
    const deleted = this.isDeleted(file);
    const isTarget = currentTab === 'trash' ? deleted : !deleted;
    if (!isTarget) return false;

    const search = this.searchTerm().toLowerCase();
    const contentSearch = this.contentSearchTerm().toLowerCase();
    const versionSearch = this.versionSearchTerm().toLowerCase();
    const hideShort = this.hideShortFiles();
    const onlyDuplicates = this.showOnlyDuplicates();
    const activeExts = this.selectedExtensions();
    const op = this.filterOperator();
    const v1 = this.filterVal1();
    const v2 = this.filterVal2();

    const matchesSearch = file.filename.toLowerCase().includes(search);
    const matchesContent = !contentSearch || file.content.toLowerCase().includes(contentSearch);
    const matchesVersion = !versionSearch || (file.version?.toLowerCase().includes(versionSearch));
    const matchesExt = activeExts.size === 0 || activeExts.has(file.extension);
    
    const matchesLength = currentTab === 'trash' || !hideShort || file.lineCount >= 10;
    const matchesDuplicate = !onlyDuplicates || duplicates.has(file.filename);
    
    let matchesNumeric = true;
    if (op !== 'none' && v1 !== null) {
      if (op === '=') matchesNumeric = file.id === v1;
      else if (op === '>') matchesNumeric = file.id > v1;
      else if (op === '<') matchesNumeric = file.id < v1;
      else if (op === 'between') matchesNumeric = file.id >= v1 && (v2 === null || file.id <= v2);
    }

    return matchesSearch && matchesContent && matchesVersion && matchesExt && matchesLength && matchesNumeric && matchesDuplicate;
  }

  duplicateFilenames = computed(() => {
    const isTrash = this.sidebarTab() === 'trash';
    const counts = new Map<string, number>();
    
    this.extractedFiles().forEach(file => {
      if (this.isDeleted(file) === isTrash) {
        counts.set(file.filename, (counts.get(file.filename) || 0) + 1);
      }
    });
    
    const duplicates = new Set<string>();
    counts.forEach((count, name) => {
      if (count > 1) duplicates.add(name);
    });
    return duplicates;
  });

  availableExtensions = computed(() => {
    const isTrash = this.sidebarTab() === 'trash';
    const exts = new Set<string>();
    
    this.extractedFiles().forEach(file => {
      if (this.isDeleted(file) === isTrash) {
        exts.add(file.extension);
      }
    });
    return Array.from(exts).sort();
  });

  filteredFiles = computed(() => {
    const currentTab = this.sidebarTab();
    const duplicates = this.duplicateFilenames();
    const onlyDuplicates = this.showOnlyDuplicates();
    
    const filtered = this.extractedFiles().filter(file => 
      this.matchesFileFilters(file, currentTab, duplicates)
    );

    if (onlyDuplicates) {
      return [...filtered].sort((a, b) => {
        const nameComp = a.filename.localeCompare(b.filename);
        if (nameComp !== 0) return nameComp;
        return a.id - b.id;
      });
    }

    return filtered;
  });

  trashCount = computed(() => this.extractedFiles().filter(f => this.isDeleted(f)).length);
  activeCount = computed(() => this.extractedFiles().filter(f => !this.isDeleted(f)).length);

  isAllFilteredSelected = computed(() => {
    const filtered = this.filteredFiles();
    if (filtered.length === 0) return false;
    const selected = this.selectedForExport();
    return filtered.every(f => selected.has(f.id));
  });

  async handleFileDrop(event: DragEvent): Promise<void> {
    event.preventDefault();
    this.isDragging.set(false);
    const files = event.dataTransfer?.files;
    if (files && files.length > 0) {
      await this.processFile(files[0]);
    }
  }

  async handleFileInput(event: Event): Promise<void> {
    const element = event.currentTarget as HTMLInputElement;
    const files = element.files;
    if (files && files.length > 0) {
      await this.processFile(files[0]);
    }
  }

  async processFile(file: File): Promise<void> {
    if (!this.appReady()) {
      this.error.set(this.t('MESSAGES.ERROR_CONFIG_LOADING'));
      return;
    }

    const name = file.name.toLowerCase();
    if (!name.endsWith('.json') && !name.endsWith('.zip')) {
      this.error.set(this.t('MESSAGES.ERROR_UNSUPPORTED'));
      return;
    }

    this.processing.set(true);
    this.error.set(null);

    try {
      let jsonContent = '';
      if (name.endsWith('.zip')) {
        const zip = new JSZip();
        const loadedZip = await zip.loadAsync(file);
        const conversationsEntry = loadedZip.file('conversations.json');
        if (!conversationsEntry) {
          throw new Error('No "conversations.json" found in the provided ZIP archive.');
        }
        jsonContent = await conversationsEntry.async('string');
      } else {
        jsonContent = await file.text();
      }

      this.rawConversations = JSON.parse(jsonContent);
      const files = this.extractCodeFromConversations(this.rawConversations);
      this.extractedFiles.set(files);
      this.applyRules(); 
      if(files.length > 0) {
        const first = this.filteredFiles()[0] || files[0];
        this.selectFile(first);
        this.selectedForExport.set(new Set(this.filteredFiles().map(f => f.id)));
      }
    } catch (err: any) {
      console.error(err);
      this.error.set(err.message || this.t('MESSAGES.ERROR_FALLBACK'));
    } finally {
      this.processing.set(false);
    }
  }

  private extractCodeFromConversations(conversations: any[]): ExtractedFile[] {
    const files: ExtractedFile[] = [];
    let fileCounter = 1;

    const beforeWindow = this.rawBeforeCount();
    const afterWindow = this.rawAfterCount();

    for (const conversation of conversations) {
      if (!conversation.mapping) continue;

      const msgList: ChatMessageNode[] = [];
      for (const key in conversation.mapping) {
        const node = conversation.mapping[key];
        if (node.message?.content?.parts) msgList.push(node);
      }
      msgList.sort((a, b) => (a.message?.create_time ?? 0) - (b.message?.create_time ?? 0));

      for (let i = 0; i < msgList.length; i++) {
        const node = msgList[i];
        const parts = node.message?.content?.parts || [];
        const originalJson = JSON.stringify(node.message, null, 2);

        const start = Math.max(0, i - beforeWindow);
        const end = Math.min(msgList.length, i + afterWindow + 1);
        const contextMessages = msgList.slice(start, end).map(m => m.message);
        const conversationContext = JSON.stringify({
          window: { start, end: end - 1, target: i },
          messages: contextMessages
        }, null, 2);

        for (const part of parts) {
          if (typeof part !== 'string') continue;
          const codeBlockRegex = /```(\w*)\n([\s\S]+?)```/g;
          let match;
          while ((match = codeBlockRegex.exec(part)) !== null) {
            let language = (match[1] || 'text').toLowerCase();
            let codeContent = match[2].trim();
            if (!codeContent) continue;

            if (codeContent.startsWith('<?php')) language = 'php';
            const lines = codeContent.split('\n');
            const extension = this.configService.getExtension(language);
            const originalFilename = `file-${fileCounter}.${extension}`;

            files.push({
              id: fileCounter++,
              filename: originalFilename,
              originalFilename: originalFilename,
              content: codeContent,
              originalJson,
              conversationContext,
              language,
              extension,
              lineCount: lines.length,
              charCount: codeContent.trim().length,
              deletedManually: false,
              deletedByRule: false
            });
          }
        }
      }
    }
    return files;
  }

  applyRules(): void {
    const rawRules = this.rulesInput().split('\n').map(r => r.trim()).filter(r => r && !r.startsWith('#'));
    
    this.extractedFiles.update(files => {
      return files.map(file => {
        let updatedFile = { 
          ...file, 
          deletedByRule: false, 
          deletionReason: undefined,
          filename: file.originalFilename,
          version: undefined 
        };

        for (const rule of rawRules) {
          const parts = rule.split('|').map(p => p.trim());
          if (parts.length < 2) continue;

          const action = parts[0].toUpperCase();
          const condition = parts[1];

          if (action === 'DELETE') {
            const isLines = condition.includes('LINES');
            const isChars = condition.includes('CHARS');
            const isId = condition.includes('ID');
            const isExt = condition.startsWith('EXT');

            if (isLines || isChars || isId) {
              const targetValue = isLines ? updatedFile.lineCount : (isChars ? updatedFile.charCount : updatedFile.id);
              let triggered = false;

              // Check for range match: "> number < number"
              const rangeMatch = condition.match(/>\s*(\d+)\s*<\s*(\d+)/i);
              if (rangeMatch) {
                const min = parseInt(rangeMatch[1], 10);
                const max = parseInt(rangeMatch[2], 10);
                if (targetValue > min && targetValue < max) triggered = true;
              } else if (condition.includes('<')) {
                const val = parseInt(condition.split('<')[1].trim(), 10);
                if (targetValue < val) triggered = true;
              } else if (condition.includes('>')) {
                const val = parseInt(condition.split('>')[1].trim(), 10);
                if (targetValue > val) triggered = true;
              } else if (condition.includes('=')) {
                const val = parseInt(condition.split('=')[1].trim(), 10);
                if (targetValue === val) triggered = true;
              } else if (condition.includes('between')) {
                const parts = condition.split(/\s+/);
                const idx = parts.indexOf('between');
                const v1 = parseInt(parts[idx + 1], 10);
                const v2 = parseInt(parts[idx + 2], 10);
                if (!isNaN(v1) && !isNaN(v2) && targetValue >= v1 && targetValue <= v2) triggered = true;
              } else {
                const parts = condition.split(/\s+/);
                // Last part usually the number if no operator specified, e.g. "ID 10"
                const val = parseInt(parts[parts.length - 1], 10);
                if (!isNaN(val) && targetValue === val) triggered = true;
              }

              if (triggered) {
                updatedFile.deletedByRule = true;
                updatedFile.deletionReason = rule;
              }
            } else if (isExt) {
              let extStr = condition.split('EXT')[1].trim();
              if (extStr.startsWith('{')) extStr = extStr.split('{')[1].split('}')[0];
              const exts = extStr.split(',').map(e => e.trim().toLowerCase());
              if (exts.includes(updatedFile.extension.toLowerCase())) {
                updatedFile.deletedByRule = true;
                updatedFile.deletionReason = rule;
              }
            }
          }

          else if (action === 'FILENAME') {
            const lines = updatedFile.content.split('\n');
            if (condition === 'HEADER') {
              const searchRange = lines.slice(0, 5);
              for (const l of searchRange) {
                const trimmed = l.trim();
                const match = trimmed.match(/^(?:\/\/|#|--)\s*(?:File:\s*)?([\w.-]+\.[a-z0-9]+)/i);
                if (match) {
                  updatedFile.filename = match[1];
                  break;
                }
              }
            } else if (condition.startsWith('MATCH LINE')) {
              const lineNum = parseInt(condition.match(/\d+/)?.[0] || '1', 10);
              const regexStr = condition.match(/\{(.*)\}/)?.[1];
              if (regexStr && lines[lineNum - 1]) {
                const match = lines[lineNum - 1].match(new RegExp(regexStr));
                if (match?.[1]) updatedFile.filename = match[1];
              }
            } else if (condition.startsWith('SEARCH')) {
              const limit = parseInt(condition.match(/\d+/)?.[0] || '10', 10);
              const regexStr = condition.match(/\{(.*)\}/)?.[1];
              if (regexStr) {
                const searchRange = lines.slice(0, limit);
                for (const l of searchRange) {
                  const match = l.match(new RegExp(regexStr));
                  if (match?.[1]) { updatedFile.filename = match[1]; break; }
                }
              }
            }
          }

          else if (action === 'VERSION') {
             const lines = updatedFile.content.split('\n');
             if (condition === 'HEADER') {
               const searchRange = lines.slice(0, 5);
               for (const l of searchRange) {
                 const trimmed = l.trim();
                 const match = trimmed.match(/(?:Installer Version|Version:?)\s*(v?[\d.]+)/i) 
                             || trimmed.match(/^(?:\/\/|#|--)\s*(v\d+(?:\.\d+)*)/i);
                 if (match) { 
                   updatedFile.version = match[1]; 
                   break; 
                 }
               }
             } else if (condition.startsWith('MATCH LINE')) {
               const lineNum = parseInt(condition.match(/\d+/)?.[0] || '1', 10);
               const regexStr = condition.match(/\{(.*)\}/)?.[1];
               if (regexStr && lines[lineNum - 1]) {
                 const match = lines[lineNum - 1].match(new RegExp(regexStr));
                 if (match?.[1]) updatedFile.version = match[1];
               }
             }
          }
        }

        if (updatedFile.filename !== updatedFile.originalFilename) {
          const parts = updatedFile.filename.split('.');
          if (parts.length > 1) updatedFile.extension = parts.pop()!.toLowerCase();
        }

        return updatedFile;
      });
    });
  }

  selectFile(file: ExtractedFile): void {
    this.selectedFile.set(file);
    this.copyButtonText.set(this.t('BTNS.COPY'));
  }

  setTab(tab: ViewTab): void {
    this.activeTab.set(tab);
    this.copyButtonText.set(this.t('BTNS.COPY'));
  }

  setSidebarTab(tab: SidebarTab): void {
    this.sidebarTab.set(tab);
    this.selectedForExport.set(new Set());
    const filtered = this.filteredFiles();
    if (filtered.length > 0) this.selectFile(filtered[0]);
    else this.selectedFile.set(null);
  }

  toggleExtension(ext: string): void {
    this.selectedExtensions.update(prev => {
      const next = new Set(prev);
      if (next.has(ext)) next.delete(ext);
      else next.add(ext);
      return next;
    });
  }

  selectAllExtensions(): void {
    this.selectedExtensions.set(new Set(this.availableExtensions()));
  }

  clearExtensions(): void {
    this.selectedExtensions.set(new Set());
  }

  toggleShortFiles(): void { this.hideShortFiles.update(v => !v); }
  toggleDuplicateFilter(): void { this.showOnlyDuplicates.update(v => !v); }

  toggleDelete(fileId: number): void {
    this.extractedFiles.update(files => {
      return files.map(f => {
        if (f.id === fileId) {
          const newState = !f.deletedManually;
          this.selectedForExport.update(prev => {
            const next = new Set(prev);
            next.delete(fileId);
            return next;
          });
          return { ...f, deletedManually: newState };
        }
        return f;
      });
    });
    
    const current = this.selectedFile();
    if (current && current.id === fileId) {
      setTimeout(() => {
        const filtered = this.filteredFiles();
        if (filtered.length > 0) this.selectFile(filtered[0]);
        else this.selectedFile.set(null);
      }, 0);
    }
  }

  bulkToggleDelete(): void {
    const selectedIds = this.selectedForExport();
    if (selectedIds.size === 0) return;
    const isTrash = this.sidebarTab() === 'trash';

    this.extractedFiles.update(files => {
      return files.map(f => {
        if (selectedIds.has(f.id)) {
          if (isTrash) return { ...f, deletedManually: false, deletedByRule: false, deletionReason: undefined };
          return { ...f, deletedManually: true };
        }
        return f;
      });
    });
    this.selectedForExport.set(new Set());
  }

  toggleExportSelection(id: number): void {
    this.selectedForExport.update(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  toggleSelectAll(): void {
    const isAllSelected = this.isAllFilteredSelected();
    const filtered = this.filteredFiles();
    this.selectedForExport.update(prev => {
      const next = new Set(prev);
      if (isAllSelected) filtered.forEach(f => next.delete(f.id));
      else filtered.forEach(f => next.add(f.id));
      return next;
    });
  }

  updateSearch(event: Event): void { this.searchTerm.set((event.target as HTMLInputElement).value); }
  updateContentSearch(event: Event): void { this.contentSearchTerm.set((event.target as HTMLInputElement).value); }
  updateVersionSearch(event: Event): void { this.versionSearchTerm.set((event.target as HTMLInputElement).value); }
  updateNumericOperator(event: Event): void { this.filterOperator.set((event.target as HTMLSelectElement).value as NumericOperator); }
  updateVal1(event: Event): void { this.filterVal1.set(Number((event.target as HTMLInputElement).value) || null); }
  updateVal2(event: Event): void { this.filterVal2.set(Number((event.target as HTMLInputElement).value) || null); }
  updateRegistryInput(event: Event): void { this.registryInput.set((event.target as HTMLTextAreaElement).value); }
  updateRulesInput(event: Event): void { this.rulesInput.set((event.target as HTMLTextAreaElement).value); }

  updateRawBefore(event: Event): void { 
    const val = parseInt((event.target as HTMLInputElement).value, 10);
    if (!isNaN(val)) this.rawBeforeCount.set(val);
  }
  updateRawAfter(event: Event): void { 
    const val = parseInt((event.target as HTMLInputElement).value, 10);
    if (!isNaN(val)) this.rawAfterCount.set(val);
  }
  updateDownloadSuffix(event: Event): void {
    this.downloadSuffix.set((event.target as HTMLSelectElement).value as DownloadSuffix);
  }

  exportTrashToRegistry(): void {
    const deleted = this.extractedFiles().filter(f => this.isDeleted(f));
    const entries = deleted.map(f => `ID: ${f.id} Filename: ${f.filename}`);
    const current = this.registryInput().split('\n').filter(l => l.trim() !== '');
    this.registryInput.set(Array.from(new Set([...current, ...entries])).join('\n'));
  }

  applyRegistry(): void {
    const text = this.registryInput();
    const regex = /ID:\s*(\d+)\s*Filename:\s*([\w.-]+)/g;
    let match;
    const ids = new Set<number>();
    const cleaned = new Set<string>();
    while ((match = regex.exec(text)) !== null) {
      ids.add(parseInt(match[1], 10));
      cleaned.add(`ID: ${match[1]} Filename: ${match[2]}`);
    }
    this.extractedFiles.update(files => files.map(f => ids.has(f.id) ? { ...f, deletedManually: true } : f));
    this.registryInput.set(Array.from(cleaned).join('\n'));
  }

  selectNext(): void {
    const current = this.selectedFile();
    if (!current) return;
    const filtered = this.filteredFiles();
    const index = filtered.indexOf(current);
    if (index !== -1 && index < filtered.length - 1) this.selectFile(filtered[index + 1]);
  }

  selectPrevious(): void {
    const current = this.selectedFile();
    if (!current) return;
    const filtered = this.filteredFiles();
    const index = filtered.indexOf(current);
    if (index > 0) this.selectFile(filtered[index - 1]);
  }

  copyCode(): void {
    const file = this.selectedFile();
    if (!file) return;
    let text = '';
    if (this.activeTab() === 'code') text = file.content;
    else if (this.activeTab() === 'json') text = file.originalJson;
    else text = file.conversationContext;
    
    navigator.clipboard.writeText(text).then(() => {
      this.copyButtonText.set(this.t('BTNS.COPIED'));
      setTimeout(() => this.copyButtonText.set(this.t('BTNS.COPY')), 2000);
    });
  }

  downloadFile(file: ExtractedFile): void {
    let finalName = file.filename;
    const suffix = this.downloadSuffix();
    
    if (suffix !== 'none') {
      const lastDotIndex = file.filename.lastIndexOf('.');
      const base = lastDotIndex !== -1 ? file.filename.substring(0, lastDotIndex) : file.filename;
      const ext = lastDotIndex !== -1 ? file.filename.substring(lastDotIndex) : '';
      
      if (suffix === 'timestamp') {
        const now = new Date();
        const ts = now.getFullYear().toString().slice(-2) + 
                   (now.getMonth() + 1).toString().padStart(2, '0') + 
                   now.getDate().toString().padStart(2, '0') + 
                   now.getHours().toString().padStart(2, '0') + 
                   now.getMinutes().toString().padStart(2, '0') + 
                   now.getSeconds().toString().padStart(2, '0');
        finalName = `${base}-${ts}${ext}`;
      } else if (suffix === 'file id') {
        finalName = `${base}-${file.id}${ext}`;
      }
    }

    const blob = new Blob([file.content], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = finalName;
    link.click();
    URL.revokeObjectURL(url);
  }

  async downloadAllFiles(): Promise<void> {
    const selection = this.selectedForExport();
    const filesToDownload = this.extractedFiles().filter(f => selection.has(f.id) && !this.isDeleted(f));
    if (filesToDownload.length === 0) return;
    const zip = new JSZip();
    filesToDownload.forEach(file => zip.file(file.filename, file.content));
    const content = await zip.generateAsync({ type: 'blob' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(content);
    link.download = `export-${filesToDownload.length}-files.zip`;
    link.click();
  }

  reset(): void {
    this.extractedFiles.set([]);
    this.rawConversations = [];
    this.selectedFile.set(null);
    this.error.set(null);
    this.processing.set(false);
    this.searchTerm.set('');
    this.contentSearchTerm.set('');
    this.versionSearchTerm.set('');
    this.selectedExtensions.set(new Set());
    this.sidebarTab.set('active');
    this.showInfoHub.set(false);
  }
}
