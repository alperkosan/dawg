import React, { useState, useEffect } from "react";
import { Play, Cpu, Sliders, Radio } from "lucide-react";
import DawgLogo from "./common/DawgLogo";
import { useLocale } from "../store/useLocaleStore";
import { BRAND_ASSETS } from "../config/brandAssets";

function StartupScreen({ onStart }) {
  const [isLoaded, setIsLoaded] = useState(false);
  const { locale, setLocale, t } = useLocale();

  useEffect(() => {
    const timer = setTimeout(() => {
      setIsLoaded(true);
    }, 180);
    return () => clearTimeout(timer);
  }, []);

  return (
    <div className="startup-screen">
      <div className="startup-screen__background">
        <div
          className="startup-screen__splash-art"
          style={{ backgroundImage: `url('${BRAND_ASSETS.splashBg}')` }}
          aria-hidden="true"
        />
        <div className="startup-screen__grid"></div>
        <div className="startup-screen__accent-line"></div>
      </div>

      {/* Top-right TR/EN switcher on Startup Screen */}
      <div className="startup-screen__lang" role="group" aria-label="Language">
        <button
          type="button"
          className={`startup-screen__lang-btn ${locale === 'tr' ? 'active' : ''}`}
          onClick={() => setLocale('tr')}
        >
          TR
        </button>
        <button
          type="button"
          className={`startup-screen__lang-btn ${locale === 'en' ? 'active' : ''}`}
          onClick={() => setLocale('en')}
        >
          EN
        </button>
      </div>

      <div className={`startup-screen__content ${isLoaded ? "loaded" : ""}`}>
        <div className="startup-screen__header">
          <div className="startup-screen__logo">
            <DawgLogo size={92} variant="icon" />
          </div>
          <h1 className="startup-screen__title">DAWG</h1>
          <div className="startup-screen__subtitle">
            <span className="startup-screen__tagline">
              {t('boot.tagline')}
            </span>
            <span className="startup-screen__description">
              {t('boot.description')}
            </span>
          </div>
        </div>

        <div className="startup-screen__features">
          <div className="startup-screen__feature">
            <div className="startup-screen__feature-icon">
              <Cpu size={17} />
            </div>
            <span>{t('boot.feat1')}</span>
          </div>
          <div className="startup-screen__feature">
            <div className="startup-screen__feature-icon">
              <Sliders size={17} />
            </div>
            <span>{t('boot.feat2')}</span>
          </div>
          <div className="startup-screen__feature">
            <div className="startup-screen__feature-icon">
              <Radio size={17} />
            </div>
            <span>{t('boot.feat3')}</span>
          </div>
        </div>

        <button onClick={onStart} className="startup-screen__button">
          <Play size={18} />
          <span>{t('boot.enter')}</span>
        </button>
      </div>
    </div>
  );
}

export default StartupScreen;
