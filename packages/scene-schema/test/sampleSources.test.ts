import { describe, expect, it } from 'vitest';
import {
  SAMPLE_CATEGORIES,
  inferSampleCategory,
  parseSampleSourceUri,
  parseStrudelSampleMap
} from '../src/sampleSources.js';

describe('Sample Source URI & Strudel manifest standard (Issue #5)', () => {
  it('parses github:, curated:, https:, and builtin: sample source URIs', () => {
    const gh = parseSampleSourceUri('github:tidalcycles/Dirt-Samples/master#bd:2');
    expect(gh.scheme).toBe('github');
    if (gh.scheme === 'github') {
      expect(gh.owner).toBe('tidalcycles');
      expect(gh.repo).toBe('Dirt-Samples');
      expect(gh.ref).toBe('master');
      expect(gh.sound).toBe('bd');
      expect(gh.index).toBe(2);
      expect(gh.manifestUrls[0]).toBe('https://cdn.jsdelivr.net/gh/tidalcycles/Dirt-Samples@master/strudel.json');
      expect(gh.manifestUrls[1]).toBe('https://raw.githubusercontent.com/tidalcycles/Dirt-Samples/master/strudel.json');
    }

    const ghDefaultBranch = parseSampleSourceUri('github:yaxu/clean-breaks');
    expect(ghDefaultBranch.scheme).toBe('github');
    if (ghDefaultBranch.scheme === 'github') {
      expect(ghDefaultBranch.ref).toBe('main');
    }

    const curated = parseSampleSourceUri('curated:tr808-kit#sd:0');
    expect(curated).toEqual({ scheme: 'curated', packId: 'tr808-kit', sound: 'sd', index: 0 });

    const builtin = parseSampleSourceUri('builtin:kick');
    expect(builtin).toEqual({ scheme: 'builtin', bank: 'kick' });

    expect(() => parseSampleSourceUri('http://insecure.example/strudel.json')).toThrow();
    expect(() => parseSampleSourceUri('github:onlyowner')).toThrow();
  });

  it('classifies Strudel / TidalCycles sound abbreviations into 8 XR categories', () => {
    expect(SAMPLE_CATEGORIES).toHaveLength(8);
    expect(inferSampleCategory('bd')).toBe('kick');
    expect(inferSampleCategory('RolandTR808_sd')).toBe('snare');
    expect(inferSampleCategory('RolandTR909_hh')).toBe('hat');
    expect(inferSampleCategory('cb')).toBe('perc');
    expect(inferSampleCategory('acid_bass')).toBe('bass');
    expect(inferSampleCategory('rhodes_chord')).toBe('chord');
    expect(inferSampleCategory('amen')).toBe('loop');
    expect(inferSampleCategory('riser_fx')).toBe('fx');
  });

  it('parses strudel.json string, array, and pitched-map entries with _base resolution', () => {
    const entries = parseStrudelSampleMap(
      {
        _base: 'https://cdn.jsdelivr.net/gh/tidalcycles/Dirt-Samples@master/',
        bd: ['bd/BT0A0A7.wav', 'bd/BT0A0D0.wav'],
        sd: 'sd/rytm-01-classic.wav',
        flbass: { c2: 'bass/c2.wav', e2: 'bass/e2.wav' }
      },
      'https://fallback.example/'
    );

    expect(entries).toHaveLength(5);
    expect(entries[0]).toEqual({
      sound: 'bd',
      index: 0,
      url: 'https://cdn.jsdelivr.net/gh/tidalcycles/Dirt-Samples@master/bd/BT0A0A7.wav',
      category: 'kick'
    });
    expect(entries[2]).toEqual({
      sound: 'sd',
      index: 0,
      url: 'https://cdn.jsdelivr.net/gh/tidalcycles/Dirt-Samples@master/sd/rytm-01-classic.wav',
      category: 'snare'
    });
    expect(entries[3]).toEqual({
      sound: 'flbass',
      index: 0,
      url: 'https://cdn.jsdelivr.net/gh/tidalcycles/Dirt-Samples@master/bass/c2.wav',
      pitchKey: 'c2',
      category: 'bass'
    });
  });
});
