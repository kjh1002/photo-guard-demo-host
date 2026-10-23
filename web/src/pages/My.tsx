import type { Me } from '../api/types'
import { Page } from '../ui'
import { ConsentSettings } from './Parent'

export function MyPage({ me }: { me: Me }) {
  const parent = me.role === 'parent'
  return (
    <Page title="마이페이지">
      <div className="settings">
        <div className="setting"><span>이름</span><span className="value">{me.name}</span></div>
        <div className="setting"><span>구분</span><span className="value">{parent ? '학부모' : '선생님'}</span></div>
        <div className="setting"><span>반</span><span className="value">{me.class_name}</span></div>
        {parent && <div className="setting"><span>아이</span><span className="value">{me.children.map((c) => c.name).join(', ')}</span></div>}
      </div>
      {parent && <ConsentSettings />}
    </Page>
  )
}
