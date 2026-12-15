Park.register({
  key: 'sukebei-nyaa', name: 'Sukebei', version: '0.0.1', minAppVersion: '0.11.0',
  type: 'video', category: 'jav', metadataOnly: true,
  description: '作品资料与磁链', homepage: 'https://sukebei.nyaa.si/',
  domains: ['nyaa.si'], network: { vpnHint: true },
  i18n: {
    'zh-Hant': { '作品资料与磁链': '作品資料與磁鏈' },
    ja: { '作品资料与磁链': '作品情報とマグネットリンク' },
    ko: { '作品资料与磁链': '작품 정보 및 마그넷 링크' },
    en: { '作品资料与磁链': 'Work information and magnet links' },
    es: { '作品资料与磁链': 'Información de obras y enlaces magnet' },
    ru: { '作品资料与磁链': 'Сведения о произведениях и magnet-ссылки' },
    ar: { '作品资料与磁链': 'معلومات الأعمال وروابط ماغنت' },
  },

  identity(value) {
    const id = String(value || '').trim();
    if (!/^\d{1,18}$/.test(id)) throw Park.error('NOT_FOUND', '作品编号无效');
    return id;
  },
  extractCode(title) {
    const raw = String(title || '');
    const fc2 = raw.match(/\bFC2[-_ ]?PPV[-_ ]?(\d{5,9})\b/i) || raw.match(/\bFC2[-_ ]?(\d{5,9})\b/i);
    if (fc2) return `FC2-PPV-${fc2[1]}`;
    const ignored = /^(?:HD|FHD|UHD|SD|MP4|MKV|AVI|WMV|MOV|WEB|WEBRIP|BLURAY|BDRIP|HDRIP|HEVC|AVC|H264|H265|X264|X265|AAC|DTS|REMUX|ISO|TS|1080P|720P|480P|2160P|4320P|60FPS|30FPS)$/i;
    const find = source => {
      for (const match of source.matchAll(/(^|[^A-Za-z0-9])([A-Za-z0-9]{2,10})[-_](\d{2,5})[A-Za-z]?(?![A-Za-z0-9])/g)) {
        if (!/[A-Za-z]/.test(match[2]) || ignored.test(match[2])) continue;
        return `${match[2].toUpperCase()}-${match[3]}`;
      }
      for (const match of source.matchAll(/(^|[^A-Za-z0-9])([A-Z]{2,5})(\d{3,5})(?![A-Za-z0-9])/g)) {
        if (ignored.test(match[2])) continue;
        return `${match[2]}-${match[3]}`;
      }
      return '';
    };
    const stripped = raw.replace(/\[[^\]]*\]|【[^】]*】/g, ' ');
    return find(stripped) || find(raw);
  },
  deriveTags(text, extra = []) {
    const labels = [];
    for (const value of extra) {
      const label = Park.html.text(value);
      if (label && label.length < 40) labels.push(label);
    }
    const quality = [String(text || ''), ...labels].join(' ');
    if (/\b(?:8k|4320p)\b/i.test(quality)) labels.push('8K');
    if (/\b(?:4k|2160p|uhd)\b/i.test(quality)) labels.push('4K');
    if (/超清/.test(quality)) labels.push('超清');
    if (/\b1080[pi]?\b|full\s*hd|fhd/i.test(quality)) labels.push('1080p');
    if (/\b720p?\b/i.test(quality)) labels.push('720p');
    if (/高清|高[畫画]質|\bhd\b/i.test(quality)) labels.push('高清');
    if (/字幕|中字|中文|\b(?:chs|cht)\b/i.test(quality)) labels.push('字幕');
    if (/字幕|中字|中文|subtitle|chinese/i.test(quality)) labels.push('hasSubtitle');
    return [...new Set(labels)];
  },
  parseMagnet(href) {
    if (!href) return null;
    let url;
    try { url = new URL(href, this.homepage); } catch (_) { return null; }
    const topic = url.searchParams.get('xt') || '';
    if (url.protocol !== 'magnet:' || !/^urn:btih:(?:[a-f0-9]{40}|[a-z2-7]{32})$/i.test(topic)) return null;
    return { key: topic.toUpperCase(), url: url.href };
  },
  addMagnet(unique, key, item) {
    const existing = unique.get(key);
    if (!existing) {
      unique.set(key, item);
      return;
    }
    unique.set(key, { ...existing, ...item, tags: [...new Set([...(existing.tags || []), ...(item.tags || [])])] });
  },
  cleanDate(value) {
    return String(value || '').trim().replace(/\s+UTC$/i, '');
  },
  remember(id, magnets) {
    this.magnetCache ??= new Map();
    this.magnetCache.delete(id);
    this.magnetCache.set(id, magnets);
    while (this.magnetCache.size > 200) this.magnetCache.delete(this.magnetCache.keys().next().value);
  },
  async page(url) {
    const response = await this.http.get(url);
    if ((response.status === 403 || response.status === 503) &&
        /cloudflare|just a moment|attention required/i.test(String(response.body || ''))) {
      throw Park.error('CLOUDFLARE', '站点验证暂未完成', { url: response.url || url });
    }
    this.http.ensureOk(response);
    const doc = Park.html.parse(response.body);
    const title = Park.html.text(doc.querySelector('title'));
    if (doc.querySelector('#challenge-form, #cf-challenge-running, .cf-turnstile') ||
        /Just a moment|Attention Required|Cloudflare/i.test(title)) {
      throw Park.error('CONFIRM_REQUIRED', '站点验证暂未完成', { url: response.url || url });
    }
    return { doc, body: response.body };
  },
  parseRows(doc) {
    const result = { rows: 0, items: [], magnetsById: new Map() };
    for (const row of doc.querySelectorAll('table.torrent-list tbody tr')) {
      result.rows += 1;
      const cells = [...row.children].filter(cell => cell.tagName === 'TD');
      if (cells.length < 8) continue;
      const link = cells[1].querySelector('a[href]');
      if (!link) continue;
      const url = Park.url.parse(link.getAttribute('href'), this.homepage, this.domains);
      const id = url && url.pathname.match(/^\/view\/(\d+)\/?$/)?.[1];
      if (!url || !id) continue;
      const title = Park.html.text(link) || String(link.getAttribute('title') || '').trim();
      if (!title) continue;
      const size = Park.html.text(cells[3]);
      const date = this.cleanDate(Park.html.text(cells[4]));
      const seeders = Park.html.text(cells[5]);
      const magnet = this.parseMagnet(cells[2].querySelector('a[href^="magnet:?"]')?.getAttribute('href'));
      if (magnet) {
        const extra = [...row.querySelectorAll('.label, .badge, .btn')];
        const rowTitles = [...row.querySelectorAll('[title]')].map(el => el.getAttribute('title') || '');
        const tags = this.deriveTags([title, ...rowTitles].join(' '), extra);
        if (/^\d+$/.test(seeders)) tags.push(`Seeders ${seeders}`);
        const list = result.magnetsById.get(id) || new Map();
        this.addMagnet(list, magnet.key, { url: magnet.url, name: title, size, date, tags });
        result.magnetsById.set(id, list);
      }
      result.items.push({ id, code: this.extractCode(title) || id, title, url: url.href, cover: '' });
    }
    return result;
  },
  async metadataSearch(value) {
    const keyword = String(value || '').trim();
    if (!keyword || keyword.length > 256) throw Park.error('CONFIG', '请输入关键词');
    const url = new URL(this.homepage);
    url.searchParams.set('f', '0');
    url.searchParams.set('c', '0_0');
    url.searchParams.set('q', keyword);
    const { doc } = await this.page(url.href);
    const info = Park.html.text(doc.querySelector('.pagination-page-info'));
    const empty = /Displaying results\s+0-0\s+out of 0 results/i.test(info);
    const table = doc.querySelector('table.torrent-list');
    if (!table) {
      if (empty) return [];
      throw Park.error('PARSE', '作品资料无效');
    }
    const parsed = this.parseRows(doc);
    if (!parsed.items.length) {
      if (empty) return [];
      throw Park.error('PARSE', '作品资料无效');
    }
    const items = parsed.items.slice(0, 100);
    for (const item of items) {
      const unique = parsed.magnetsById.get(item.id);
      if (unique) this.remember(item.id, [...unique.values()].slice(0, 500));
    }
    return items;
  },
  async metadataDetail(value) {
    const id = this.identity(value), url = `${this.homepage}view/${id}`;
    const { doc } = await this.page(url);
    const panel = doc.querySelector('.panel');
    const title = Park.html.text(doc.querySelector('.panel .panel-heading .panel-title'));
    const fields = {};
    if (panel) {
      for (const row of panel.querySelectorAll('.panel-body .row')) {
        const cells = [...row.children];
        for (let i = 0; i < cells.length - 1; i++) {
          if (!/\bcol-md-1\b/.test(cells[i].className || '') || !/\bcol-md-5\b/.test(cells[i + 1].className || '')) continue;
          const label = Park.html.text(cells[i]).replace(/[:：]/g, '').trim();
          if (label && !(label in fields)) fields[label] = Park.html.text(cells[i + 1]);
        }
      }
    }
    if (!title || !Object.keys(fields).length) throw Park.error('PARSE', '作品资料无效');
    const code = this.extractCode(title) || id;
    const rawDate = this.cleanDate(fields['Date']);
    const releaseDate = /^\d{4}-\d{2}-\d{2}/.test(rawDate) ? rawDate.slice(0, 10) : rawDate;
    const size = fields['File size'] || '';
    const seeders = fields['Seeders'] || '';
    const tags = this.deriveTags(title);
    if (size) tags.push(size);
    if (/^\d+$/.test(seeders)) tags.push(`Seeders ${seeders}`);
    const magnets = new Map();
    for (const link of doc.querySelectorAll('.panel .panel-footer a[href^="magnet:?"]')) {
      const magnet = this.parseMagnet(link.getAttribute('href'));
      if (!magnet) continue;
      this.addMagnet(magnets, magnet.key, {
        url: magnet.url, name: title, size, date: this.cleanDate(fields['Date']), tags: [...new Set(tags)],
      });
    }
    this.remember(id, [...magnets.values()].slice(0, 500));
    const description = doc.querySelector('#torrent-description');
    return {
      id, code, title, cover: '', url,
      description: description ? Park.html.paragraphs(description).join('\n') : '',
      releaseDate,
      publisher: fields['Submitter'] || '',
      tags: [...new Set(tags)],
      images: [],
    };
  },
  async metadataMagnets(value) {
    const id = this.identity(value);
    if (this.magnetCache?.has(id)) return this.magnetCache.get(id);
    await this.metadataDetail(id);
    return this.magnetCache?.get(id) || [];
  },
});
