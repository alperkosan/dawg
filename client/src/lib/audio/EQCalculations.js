import { matchedEQ } from '../../../public/worklets/matched-eq.js';
import { bandSections } from '../../../public/worklets/eq-bands.js';

export class EQCalculations {
  static calculateBiquadCoefficients(type, frequency, gain, Q, sampleRate = 44100, reduction = 0) {
    return matchedEQ(type, frequency, gain, Q, sampleRate, reduction);
  }

  /** The biquads of a whole band, in order: more than one for a cut steeper than 12 dB/oct (`slope`). */
  static bandSections(band, sampleRate = 44100, reduction = 0) {
    return bandSections(band, sampleRate, reduction);
  }

  /**
   * Verilen katsayılar ve frekans için büyüklük (dB) ve faz tepkisini hesaplar.
   * REHBERE GÖRE GÜNCELLENDİ: Karmaşık sayılarla daha doğru bir hesaplama. 
   */
  static getFrequencyResponse(coeffs, freq, sampleRate) {
    const { b0, b1, b2, a1, a2 } = coeffs;
    const w = 2 * Math.PI * freq / sampleRate;
    
    const numReal = b0 + b1 * Math.cos(-w) + b2 * Math.cos(-2 * w);
    const numImag = b1 * Math.sin(-w) + b2 * Math.sin(-2 * w);
    const denReal = 1 + a1 * Math.cos(-w) + a2 * Math.cos(-2 * w);
    const denImag = a1 * Math.sin(-w) + a2 * Math.sin(-2 * w);
    
    const denMagSq = denReal * denReal + denImag * denImag;
    
    const real = (numReal * denReal + numImag * denImag) / denMagSq;
    const imag = (numImag * denReal - numReal * denImag) / denMagSq;
    
    const magnitude = Math.sqrt(real * real + imag * imag);
    const magnitudeDB = 20 * Math.log10(magnitude);
    const phase = Math.atan2(imag, real);

    return { magnitudeDB, phase };
  }

  /**
   * Tüm EQ bantlarının birleşik frekans tepki eğrisini oluşturur.
   */
  static generateResponseCurve(bands, sampleRate = 44100, points = 128) {
    // *** ONARIM: Savunma mekanizması eklendi ***
    // 'bands' parametresinin bir dizi olduğundan emin ol. Değilse, boş bir eğri döndür.
    if (!Array.isArray(bands)) {
        console.warn("EQCalculations: 'generateResponseCurve' fonksiyonuna dizi olmayan bir 'bands' parametresi gönderildi.", bands);
        return [];
    }

    const curve = [];
    const minFreq = 20;
    const maxFreq = sampleRate / 2;
    
    for (let i = 0; i < points; i++) {
        const percent = i / (points - 1);
        const freq = minFreq * Math.pow(maxFreq / minFreq, percent);
        
        let totalMagnitudeDB = 0;
        
        bands.forEach(band => {
            if (!band.active) return;
            const sections = this.bandSections(band, sampleRate);
            for (const coeffs of sections) totalMagnitudeDB += this.getFrequencyResponse(coeffs, freq, sampleRate).magnitudeDB;
        });
        
        curve.push({ frequency: freq, magnitudeDB: totalMagnitudeDB });
    }
    return curve;
  }
}