import React, { useEffect, useState } from 'react';
import api, { type ChildWindowConfig } from './services/bridge';
import { LanguageProvider } from './i18n';
import { MainPage } from './pages/MainPage';
import { ChildWindowPage } from './pages/ChildWindowPage';

export const App: React.FC = () => {
  const [childCfg, setChildCfg] = useState<ChildWindowConfig | null>(null);

  useEffect(() => {
    api.child
      .init()
      .then(setChildCfg)
      .catch(() =>
        setChildCfg({
          isChild: false,
          mode: '',
          param: '',
          key: '',
          bridgeAddr: '127.0.0.1:45890',
        })
      );
  }, []);

  if (!childCfg) {
    return <div className="h-screen w-screen bg-[#F8FAFC]" />;
  }

  return (
    <LanguageProvider>
      {childCfg.isChild ? <ChildWindowPage config={childCfg} /> : <MainPage />}
    </LanguageProvider>
  );
};

export default App;
