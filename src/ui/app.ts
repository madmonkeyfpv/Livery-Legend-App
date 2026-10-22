import * as THREE from 'three';
import { Archive, openZipArchive } from '../zip/archive';
import { listAircraft, resolveAircraft, type AircraftEntry, type ResolvedAircraft } from '../msfs/discover';
import { assembleModel, type AssembledModel } from '../msfs/assemble';
import { PART_CLASSES, profileMatches, validateProfile, type AircraftProfile, type PartClass } from '../msfs/profile';
import { buildFrame, type SideFrame } from '../paint/frame';
import { buildSheets, classifyParts, paintableSheet, type Sheet } from '../paint/classify';
import { defaultDesign, type Design, type LogoLayer } from '../paint/design';
import { decodeLogo, newLogoId, setLogo } from '../paint/logos';
import { AI_ENDPOINT, fetchLogoImage, requestLivery } from '../ai/client';
import { applyAiLivery, type PendingLogo } from '../ai/apply';
import { buildArt, type DoorBox } from '../paint/art';
import { doorBoxes } from '../paint/painter';
import { finalizePixels, previewSurface, renderPreviewSheet, renderSheet, type BaseMode, type PaintJob } from '../paint/render';
import type { Surface } from '../paint/raster';
import { decodeDds, encodeBC1Dds, type DecodedImage } from '../dds/dds';
import { Preview, canvasToJpeg } from '../preview/scene';
import { COPIED_FLTSIM_KEYS, buildLiveryPackage } from '../export/package';
import { zipPackage } from '../export/zip';
import { DEMO_MODE } from '../config';
import { basename } from '../util/path';
import { designPanel } from './designPanel';
import { h, select, textField } from './dom';
import fenixA320 from '../profiles/fenix-a320.json';

const BUILTIN_PROFILES: AircraftProfile[] = [validateProfile(fenixA320)];
const PREVIEW_RES = 1024;
const tick = () => new Promise<void>((r) => setTimeout(r, 0));
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

export class App {
  private archive?: Archive;
  private aircraft: AircraftEntry[] = [];
  private resolved?: ResolvedAircraft;
  private model?: AssembledModel;
  private frame?: SideFrame;
  private classes: Uint8Array[] = [];
  private sheets: Sheet[] = [];
  private bases = new Map<string, DecodedImage>();
  private surfaces = new Map<string, Surface>();
  private doors: { left?: DoorBox; right?: DoorBox } = {};
  private design: Design = defaultDesign();
  private profile?: AircraftProfile;
  private userProfile?: AircraftProfile;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private baseManifest?: any;
  private preview: Preview;
  private repaintTimer = 0;
  private busy = false;
  private exportOpts = { creator: '', livery: 'My Livery', basePackage: '', resolution: '4096', baseMode: 'auto' as BaseMode };

  constructor() {
    this.preview = new Preview($('preview'));
    this.bindUpload();
    this.renderDesignPanel();
    this.bindAi();
    this.buildExportForm();
    $('profile-file').addEventListener('change', (e) => this.loadProfileFile((e.target as HTMLInputElement).files?.[0]));
    $('profile-template').addEventListener('click', () => this.downloadProfileTemplate());
    $('load-aircraft').addEventListener('click', () => this.loadSelectedAircraft());
  }

  private renderDesignPanel(): void {
    $('design').replaceChildren(
      designPanel(this.design, {
        onChange: () => this.scheduleRepaint(),
        rebuild: () => this.renderDesignPanel(),
        addLogoFile: async (file) => {
          try {
            await this.addLogo(file, { name: file.name.replace(/\.[^.]+$/, ''), url: 'upload', placement: 'fin', size: 0.5, mirrorRight: false });
            this.renderDesignPanel();
            this.scheduleRepaint();
          } catch (e) {
            this.status(`Logo not added: ${(e as Error).message}`, 'error');
          }
        },
      }),
    );
  }

  private async addLogo(blob: Blob, meta: PendingLogo): Promise<void> {
    const img = await decodeLogo(blob);
    const layer: LogoLayer = {
      id: newLogoId(),
      name: meta.name,
      source: meta.url,
      enabled: true,
      placement: meta.placement,
      size: meta.size,
      dx: 0,
      dy: 0,
      mirrorRight: meta.mirrorRight,
    };
    setLogo(layer.id, img);
    this.design.logos.push(layer);
  }

  // ------------------------------------------------------------ AI livery

  private bindAi(): void {
    const box = $('ai');
    if (!AI_ENDPOINT) {
      box.querySelector<HTMLElement>('.ai-form')!.hidden = true;
      box.querySelector<HTMLElement>('.ai-off')!.hidden = false;
      return;
    }
    $('ai-go').addEventListener('click', () => this.generateLivery());
    $<HTMLTextAreaElement>('ai-prompt').addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) this.generateLivery();
    });
  }

  private aiBusy = false;

  private async generateLivery(): Promise<void> {
    const prompt = $<HTMLTextAreaElement>('ai-prompt').value.trim();
    if (!prompt || this.aiBusy) return;
    this.aiBusy = true;
    const btn = $<HTMLButtonElement>('ai-go');
    const out = $('ai-result');
    btn.disabled = true;
    out.replaceChildren(h('p', { class: 'hint' }, 'Researching and designing… this can take a minute or two.'));
    try {
      const entry = this.resolved?.entry;
      const raw = await requestLivery({
        prompt,
        aircraft: entry ? { title: entry.title, manufacturer: entry.manufacturer, type: entry.type } : undefined,
      });
      const applied = applyAiLivery(this.design, raw);
      this.design = applied.design;
      const failed: string[] = [];
      for (const logo of applied.logos) {
        try {
          await this.addLogo(await fetchLogoImage(logo.url), logo);
        } catch (e) {
          failed.push(`${logo.name}: ${(e as Error).message}`);
        }
      }
      this.renderDesignPanel();
      this.repaint();
      const parts: (HTMLElement | null)[] = [
        h('p', {}, applied.summary || 'Design applied.'),
        applied.logos.length ? h('p', { class: 'hint' }, `Logos: ${applied.logos.length - failed.length} of ${applied.logos.length} loaded.`) : null,
        ...failed.map((f) => h('p', { class: 'hint warn' }, `Couldn't load ${f}. You can add the image yourself under Design → Logos.`)),
        applied.sources.length
          ? h('details', { class: 'sub' }, h('summary', {}, 'Sources'), h('ul', { class: 'sources' }, ...applied.sources.map((u) => h('li', {}, h('a', { href: u, target: '_blank', rel: 'noopener noreferrer' }, u)))))
          : null,
      ];
      out.replaceChildren(...parts.filter((p): p is HTMLElement => p !== null));
      this.status(this.frame ? 'AI livery applied. Fine-tune it below.' : 'AI livery ready. Upload an aircraft to see it painted.', 'ok');
    } catch (e) {
      out.replaceChildren(h('p', { class: 'hint warn' }, `Couldn't generate a livery: ${(e as Error).message}`));
    } finally {
      btn.disabled = false;
      this.aiBusy = false;
    }
  }

  // ------------------------------------------------------------ status

  private status(msg: string, kind: 'info' | 'warn' | 'error' | 'ok' = 'info'): void {
    const el = $('status');
    el.textContent = msg;
    el.className = `status ${kind}`;
    if (kind !== 'info') this.log(msg, kind);
  }

  private log(msg: string, kind = 'info'): void {
    const li = h('li', { class: kind }, msg);
    $('log').prepend(li);
  }

  private setStep(n: number): void {
    document.querySelectorAll<HTMLElement>('[data-step]').forEach((el) => {
      const s = Number(el.dataset.step);
      el.classList.toggle('locked', s > n);
    });
  }

  // ------------------------------------------------------------ upload

  private bindUpload(): void {
    const drop = $('drop');
    const input = $<HTMLInputElement>('zip-file');
    input.addEventListener('change', () => input.files?.[0] && this.openZip(input.files[0]));
    drop.addEventListener('dragover', (e) => {
      e.preventDefault();
      drop.classList.add('over');
    });
    drop.addEventListener('dragleave', () => drop.classList.remove('over'));
    drop.addEventListener('drop', (e) => {
      e.preventDefault();
      drop.classList.remove('over');
      const f = e.dataTransfer?.files?.[0];
      if (f) this.openZip(f);
    });
  }

  private async openZip(file: File): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      this.status(`Reading zip directory of ${file.name} (${(file.size / 1e6).toFixed(0)} MB)…`);
      this.archive = await openZipArchive(file);
      const man = this.archive.resolve('manifest.json');
      this.baseManifest = man ? JSON.parse(await this.archive.readText(man)) : undefined;
      if (!man) this.log('No manifest.json at the package root; the livery dependency will need the base package name.', 'warn');
      if (!this.archive.resolve('layout.json')) this.log('No layout.json at the package root (not needed for painting).', 'warn');
      this.aircraft = await listAircraft(this.archive);
      if (!this.aircraft.length) throw new Error('No aircraft found under SimObjects/Airplanes/* (liveries with base_container are skipped).');
      this.exportOpts.basePackage = this.archive.packageFolder ?? this.baseManifest?.name ?? this.baseManifest?.title ?? '';
      ($('base-package') as HTMLInputElement).value = this.exportOpts.basePackage;
      const sel = $<HTMLSelectElement>('aircraft-select');
      sel.replaceChildren(
        ...this.aircraft.map((a, i) => h('option', { value: i }, `${a.title}${a.type ? ` — ${a.manufacturer} ${a.type}` : ''} (${a.name})`)),
      );
      this.status(`Found ${this.aircraft.length} aircraft. Choose one and load its model.`, 'ok');
      this.setStep(2);
    } catch (e) {
      this.status(String((e as Error).message ?? e), 'error');
    } finally {
      this.busy = false;
    }
  }

  // ------------------------------------------------------------ profiles

  private async loadProfileFile(file?: File): Promise<void> {
    if (!file) return;
    try {
      this.userProfile = validateProfile(JSON.parse(await file.text()));
      this.status(`Loaded profile "${this.userProfile.name}". Reload the model to apply it.`, 'ok');
    } catch (e) {
      this.status(`Profile not loaded: ${(e as Error).message}`, 'error');
    }
  }

  private downloadProfileTemplate(): void {
    if (!this.resolved) return;
    const p: AircraftProfile = {
      name: this.resolved.entry.type || this.resolved.entry.name,
      match: { folder: `^${this.resolved.entry.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$` },
      anchors: {},
      nodeClasses: {},
      sheetClasses: Object.fromEntries(this.sheets.map((s) => [s.name, s.override ?? s.dominant])),
      registration: { L: 0.72, Y: 0.79, height: 0.11 },
      titles: { L: 0.3, Y: 0.79, height: 0.15 },
    };
    download(new Blob([JSON.stringify(p, null, 2)], { type: 'application/json' }), `${this.resolved.entry.name}.profile.json`);
  }

  // ------------------------------------------------------------ model

  private async loadSelectedAircraft(): Promise<void> {
    if (!this.archive || this.busy) return;
    const entry = this.aircraft[Number($<HTMLSelectElement>('aircraft-select').value) || 0];
    if (!entry) return;
    this.busy = true;
    try {
      const archive = this.archive;
      this.status(`Resolving ${entry.title}…`);
      this.resolved = await resolveAircraft(archive, entry);
      for (const w of this.resolved.warnings) this.log(w, 'warn');
      this.profile = this.userProfile ?? BUILTIN_PROFILES.find((p) => profileMatches(p, entry.name, entry.title));
      if (this.profile) this.log(`Using aircraft profile: ${this.profile.name}`, 'ok');
      if (this.profile?.windowLineY) this.design.cheatline.height = this.profile.windowLineY;
      this.model = await assembleModel(archive, this.resolved, this.profile, (m) => this.status(m));
      for (const l of this.model.log) this.log(l);
      this.status('Analysing geometry…');
      await tick();
      this.frame = buildFrame(this.model.parts);
      this.classes = classifyParts(this.model.parts, this.frame, this.profile);
      this.sheets = buildSheets(this.model.parts, this.classes, this.frame, this.profile);
      this.doors = doorBoxes(this.model.parts, this.classes, this.frame);
      this.log(
        `Fuselage ${this.frame.length.toFixed(1)} m long, ${this.frame.H.toFixed(2)} m high; ${this.frame.fin ? 'fin found' : 'no fin found'}; ` +
          `nose gear doors: ${this.doors.left || this.doors.right ? 'found' : 'not found (gear may be retracted in the default pose)'}.`,
      );
      this.bases.clear();
      this.surfaces.clear();
      for (const s of this.sheets) {
        if (!s.path) {
          this.log(`Texture ${s.name} is not in the upload; it can't be painted.`, 'warn');
          continue;
        }
        this.status(`Decoding ${s.name}…`);
        await tick();
        const base = decodeDds(await archive.read(s.path), PREVIEW_RES);
        if (base.format === 'BC7' || base.format === 'UNKNOWN') this.log(`${s.name} is ${base.format}; using flat grey as its base.`, 'warn');
        this.bases.set(s.key, base);
      }
      const extra = await this.loadExtraTextures();
      this.preview.setModel(this.model.parts, new Set(this.sheets.map((s) => s.key)), extra);
      this.renderSheetList();
      this.setStep(4);
      this.repaint();
      this.status(`${entry.title}: ${this.sheets.filter(paintableSheet).length} paintable sheets. Design away.`, 'ok');
    } catch (e) {
      console.error(e);
      this.status(String((e as Error).message ?? e), 'error');
    } finally {
      this.busy = false;
    }
  }

  /** Unpainted textures for the preview (decoded small). */
  private async loadExtraTextures(): Promise<Map<string, THREE.Texture>> {
    const out = new Map<string, THREE.Texture>();
    const sheetKeys = new Set(this.sheets.map((s) => s.key));
    const seen = new Set<string>();
    for (const p of this.model!.parts) {
      const key = (p.texture ?? '').toLowerCase();
      if (!key || sheetKeys.has(key) || seen.has(key) || !p.texturePath || !/\.dds$/i.test(p.texturePath)) continue;
      seen.add(key);
      if ((this.archive!.size(p.texturePath) ?? 0) > 96e6) continue;
      try {
        this.status(`Preview texture ${p.texture}…`);
        await tick();
        const img = decodeDds(await this.archive!.read(p.texturePath), 512);
        const t = new THREE.DataTexture(new Uint8Array(img.data.buffer as ArrayBuffer), img.width, img.height, THREE.RGBAFormat);
        t.colorSpace = THREE.SRGBColorSpace;
        t.wrapS = t.wrapT = THREE.RepeatWrapping;
        t.generateMipmaps = true;
        t.minFilter = THREE.LinearMipmapLinearFilter;
        t.needsUpdate = true;
        out.set(key, t);
      } catch {
        /* preview only */
      }
    }
    return out;
  }

  private renderSheetList(): void {
    const list = $('sheets');
    list.replaceChildren();
    const opts: [string, string][] = [['auto', 'Auto'], ...PART_CLASSES.map((c) => [c, c] as [string, string]), ['skip', 'Do not paint']];
    for (const s of this.sheets) {
      const row = h('div', { class: 'sheet-row' });
      const info = h('span', { class: 'sheet-info' });
      const update = () => {
        info.textContent = `${paintableSheet(s) ? 'painted' : 'not painted'} · detected ${s.dominant}`;
        row.classList.toggle('muted', !paintableSheet(s));
      };
      row.append(
        h('span', { class: 'sheet-name', title: s.path ?? 'missing' }, s.name),
        info,
        select<string>('', opts, () => s.override ?? 'auto', (v) => (s.override = v === 'auto' ? undefined : (v as PartClass | 'skip')), () => {
          this.surfaces.delete(s.key);
          update();
          this.repaint();
        }),
      );
      update();
      list.appendChild(row);
    }
  }

  // ------------------------------------------------------------ painting

  private job(artWidth: number): PaintJob {
    const art = buildArt(this.frame!, this.design, this.profile, this.doors, artWidth);
    return { frame: this.frame!, design: this.design, art, baseMode: this.exportOpts.baseMode };
  }

  private scheduleRepaint(): void {
    clearTimeout(this.repaintTimer);
    this.repaintTimer = window.setTimeout(() => this.repaint(), 120);
  }

  private repaint(): void {
    if (!this.frame) return;
    const job = this.job(2048);
    for (const s of this.sheets) {
      const base = this.bases.get(s.key);
      if (!base) continue;
      let rgba: Uint8ClampedArray;
      if (paintableSheet(s)) {
        let surf = this.surfaces.get(s.key);
        if (!surf) this.surfaces.set(s.key, (surf = previewSurface(s, this.frame, base)));
        rgba = renderPreviewSheet(s, surf, base, job);
      } else rgba = finalizePixels(base.data.slice(), base.width, base.height);
      this.preview.setSheetPixels(s.key, rgba, base.width, base.height);
    }
  }

  // ------------------------------------------------------------ export

  private buildExportForm(): void {
    const o = this.exportOpts;
    const noop = () => {};
    const bp = textField('Base package (folder name)', () => o.basePackage, (v) => (o.basePackage = v), noop);
    bp.querySelector('input')!.id = 'base-package';
    $('export-form').append(
      textField('Creator', () => o.creator, (v) => (o.creator = v), noop, { maxlength: 32, placeholder: 'your name' }),
      textField('Livery name', () => o.livery, (v) => (o.livery = v), noop, { maxlength: 40 }),
      bp,
      select('Texture size', [['4096', '4096 (max)'], ['2048', '2048']], () => o.resolution, (v) => (o.resolution = v), noop),
      select<BaseMode>('Base sheets', [['auto', 'Auto'], ['multiply', 'Multiply over base'], ['desaturate', 'Greyscale base first']], () => o.baseMode, (v) => (o.baseMode = v), () => this.repaint()),
    );
    $('export-btn').addEventListener('click', () => this.export());
  }

  private async export(): Promise<void> {
    if (!this.archive || !this.resolved || !this.frame || this.busy) return;
    const o = this.exportOpts;
    if (!o.creator.trim() || !o.livery.trim()) {
      this.status('Enter a creator and a livery name first.', 'warn');
      return;
    }
    this.busy = true;
    const bar = $<HTMLProgressElement>('export-progress');
    bar.hidden = false;
    try {
      const job = this.job(4096);
      const sheets = this.sheets.filter(paintableSheet);
      const textures: { name: string; dds: Uint8Array }[] = [];
      for (let i = 0; i < sheets.length; i++) {
        const s = sheets[i];
        const step = async (label: string, f: number) => {
          bar.value = (i + f) / (sheets.length + 1);
          this.status(`${label} ${s.name} (${Math.round(f * 100)}%)`);
          await tick();
        };
        await step('Decoding', 0);
        const base = decodeDds(await this.archive.read(s.path!), Number(o.resolution));
        const rgba = await renderSheet(s, base, job, (f) => step('Painting', f * 0.5));
        const dds = await encodeBC1Dds(rgba, base.width, base.height, (f) => step('Encoding BC1', 0.5 + f * 0.5));
        textures.push({ name: basename(s.path!), dds });
      }
      this.status('Rendering thumbnails…');
      await tick();
      const thumb = this.preview.renderThumbnail(1624, 584);
      const fltsim = this.resolved.fltsim;
      const pkg = buildLiveryPackage({
        creator: o.creator.trim(),
        liveryName: o.livery.trim(),
        baseFolder: this.resolved.entry.name,
        baseTextureDir: this.resolved.textureDir,
        baseFallbacks: this.resolved.baseFallbacks,
        baseTitle: fltsim?.title || this.resolved.entry.title,
        uiManufacturer: this.resolved.entry.manufacturer,
        uiType: this.resolved.entry.type,
        registration: this.design.text.registration.trim(),
        extraFltsim: COPIED_FLTSIM_KEYS.filter((k) => fltsim?.entries.has(k)).map((k) => [k, fltsim!.entries.get(k)!]),
        basePackageName: o.basePackage.trim() || undefined,
        baseManifest: this.baseManifest,
        textures,
        thumbnail: await canvasToJpeg(thumb, 1624, 584),
        thumbnailSmall: await canvasToJpeg(thumb, 600, 216),
        date: new Date(),
        demo: DEMO_MODE,
      });
      this.status('Zipping…');
      const blob = await zipPackage(pkg.names.packageFolder, pkg.files);
      bar.value = 1;
      download(blob, `${pkg.names.packageFolder}.zip`);
      this.status(`Done: ${pkg.names.packageFolder}.zip (${(blob.size / 1e6).toFixed(1)} MB). Extract it into your Community folder.`, 'ok');
    } catch (e) {
      console.error(e);
      this.status(`Export failed: ${(e as Error).message ?? e}`, 'error');
    } finally {
      this.busy = false;
    }
  }
}

function download(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: name }) as HTMLAnchorElement;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
