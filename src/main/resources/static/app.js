const app = document.querySelector('#app');
const userNav = document.querySelector('#user-nav');
let timer, offset = 0, currentUser = null, adminOnlyFormCreation = false, homeTab = 'open';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const date = s => new Date(s).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', hour12: false });
const time = s => {
  const d = new Date(s);
  return d.toLocaleTimeString('en-GB', { timeZone: 'Asia/Seoul', hour12: false }) + '.' + String(d.getUTCMilliseconds()).padStart(3, '0');
};
const maskName = s => {
  const str = String(s ?? '').trim();
  if (str.includes('*')) return str;
  const len = str.length;
  if (len <= 1) return '*';
  if (len === 2) return str[0] + '*';
  if (len === 3) return str[0] + '*' + str[2];
  if (len === 4) return str[0] + '**' + str[3];
  if (len === 5) return str[0] + '***' + str[4];
  const rem = len - 3;
  const front = Math.ceil(rem / 2);
  const back = Math.floor(rem / 2);
  return str.slice(0, front) + '***' + str.slice(len - back);
};

function toast(s) {
  const t = document.querySelector('#toast');
  t.textContent = s;
  t.style.display = 'block';
  setTimeout(() => t.style.display = 'none', 5000);
}

async function api(path, method = 'GET', body) {
  const r = await fetch('/api' + path, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Formlimpic': 'formlimpic' },
    body: body ? JSON.stringify(body) : undefined
  });
  const data = await r.json();
  if (!r.ok) throw Error(data.message || '요청에 실패했습니다. 다시 시도해주세요.');
  if (data.serverTime) offset = Date.parse(data.serverTime) - Date.now();
  if (data.adminOnlyFormCreation !== undefined) adminOnlyFormCreation = !!data.adminOnlyFormCreation;
  return data;
}

const now = () => Date.now() + offset;

function phase(f) {
  if (now() >= Date.parse(f.expiresAt)) return '결과 공개';
  if (now() >= Date.parse(f.startsAt)) return '접수 중';
  if (now() >= Date.parse(f.startsAt) - 600000) return '미리 작성 가능';
  return '오픈 예정';
}

async function checkAuth() {
  try {
    const res = await api('/auth/me');
    currentUser = res.loggedIn ? res.user : null;
  } catch {
    currentUser = null;
  }
  try {
    const formsRes = await api('/forms');
    adminOnlyFormCreation = !!formsRes.adminOnlyFormCreation;
  } catch {}
  renderNav();
}

function renderNav() {
  if (!userNav) return;
  if (currentUser) {
    const isAdmin = currentUser.role === 'ADMIN';
    userNav.innerHTML = `
      <span class="user-name">${esc(currentUser.username)}님${isAdmin ? ' <span class="admin-badge">👑 <span class="admin-badge-text">관리자</span></span>' : ''}</span>
      <a href="#my" class="button secondary btn-sm">마이페이지</a>
      <button type="button" class="secondary btn-sm" id="logout-btn">로그아웃</button>
    `;
    document.querySelector('#logout-btn').onclick = async () => {
      try {
        await api('/auth/logout', 'POST');
        currentUser = null;
        renderNav();
        toast('로그아웃되었습니다.');
        location.hash = '';
      } catch (e) {
        toast(e.message);
      }
    };
  } else {
    userNav.innerHTML = `
      <a href="#login" class="button secondary btn-sm">로그인</a>
      <a href="#signup" class="button btn-sm">회원가입</a>
    `;
  }
}

async function route() {
  clearInterval(timer);
  try {
    const raw = location.hash.slice(1);
    const cleanRaw = raw.split('?')[0];
    const [kind, id, extra] = cleanRaw.split('/');

    if (kind === 'login') return renderLogin();
    if (kind === 'signup') return renderSignup();
    if (kind === 'privacy') return renderPrivacy();
    if (kind === 'my') return await renderMyPage(id || 'submissions');
    if (kind === 'admin') return await renderAdminPage(id || 'users');
    if (kind === 'new') {
      if (!currentUser) {
        toast('폼림픽을 개설하려면 먼저 로그인해주세요.');
        location.hash = 'login';
        return;
      }
      if (adminOnlyFormCreation && currentUser.role !== 'ADMIN') {
        toast('현재 관리자만 새 폼림픽을 개설할 수 있습니다.');
        location.hash = '';
        return;
      }
      return renderCreate();
    }
    if (kind === 'form') return await renderDetail(id);
    if (kind === 'submit') {
      if (!currentUser) {
        toast('신청을 위해 먼저 로그인해주세요.');
        location.hash = 'login';
        return;
      }
      return await renderWizard(id);
    }
    await renderHome();
  } catch (e) {
    toast(e.message);
    app.innerHTML = '<div class="empty">화면을 불러오지 못했습니다. <a href="#">홈으로</a></div>';
  }
}

function renderLogin() {
  const kakaoError = new URLSearchParams(location.hash.split('?')[1] || '').get('kakaoError');
  if (kakaoError === 'cancel') {
    setTimeout(() => toast('카카오 로그인이 취소되었습니다.'), 100);
  } else if (kakaoError === 'deleted') {
    setTimeout(() => toast('삭제 대기 중인 계정입니다. 관리자에게 복구를 문의하세요.'), 100);
  } else if (kakaoError === 'fail') {
    setTimeout(() => toast('카카오 로그인 중 오류가 발생했습니다. 다시 시도해주세요.'), 100);
  }

  app.innerHTML = `
    <div class="panel auth-box">
      <a class="back" href="#">← 홈으로</a>
      <h1>로그인</h1>
      <p>아이디와 비밀번호로 로그인하여 폼림픽에 참여하세요.</p>
      
      <div id="kakao-login-area" style="margin-bottom:16px;">
        <button type="button" id="btn-kakao-login" class="btn-kakao" style="width:100%;">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="#381E1F" style="vertical-align:middle;margin-right:8px;">
            <path d="M12 3c-4.97 0-9 3.185-9 7.115 0 2.557 1.707 4.8 4.27 6.054-.188.702-.682 2.545-.78 2.94-.122.49.179.483.377.351.156-.104 2.48-1.685 3.486-2.37.53.076 1.077.116 1.647.116 4.97 0 9-3.185 9-7.115S16.97 3 12 3z"/>
          </svg>
          카카오로 3초 만에 시작하기
        </button>
        <div class="auth-divider">
          <span>또는 일반 로그인</span>
        </div>
      </div>

      <form id="login-form">
        <label class="field">
          <span>아이디</span>
          <input name="username" required autocomplete="username" autofocus placeholder="아이디 입력">
        </label>
        <label class="field">
          <span>비밀번호</span>
          <input name="password" type="password" required autocomplete="current-password" placeholder="비밀번호 입력">
        </label>
        <button style="width:100%;margin-top:12px;">로그인</button>
      </form>
      <p class="small" style="text-align:center;margin-top:20px;">
        계정이 없으신가요? <a href="#signup">회원가입하기</a>
      </p>
    </div>
  `;

  const btnKakao = document.querySelector('#btn-kakao-login');
  if (btnKakao) {
    btnKakao.onclick = async () => {
      btnKakao.disabled = true;
      try {
        const res = await api('/auth/kakao/url');
        if (res.available && res.url) {
          location.href = res.url;
        } else {
          toast('카카오 로그인이 아직 서버에 설정되지 않았습니다.');
          btnKakao.disabled = false;
        }
      } catch (err) {
        toast('카카오 로그인 연결 실패: ' + err.message);
        btnKakao.disabled = false;
      }
    };
  }

  document.querySelector('#login-form').onsubmit = async e => {
    e.preventDefault();
    const b = e.submitter;
    b.disabled = true;
    const f = new FormData(e.target);
    try {
      await api('/auth/login', 'POST', {
        username: f.get('username'),
        password: f.get('password')
      });
      await checkAuth();
      toast('로그인되었습니다.');
      location.hash = '';
    } catch (x) {
      toast(x.message);
      b.disabled = false;
    }
  };
}

function renderSignup() {
  app.innerHTML = `
    <div class="panel auth-box">
      <a class="back" href="#">← 홈으로</a>
      <h1>회원가입</h1>
      <p>비밀번호는 BCrypt로 암호화되어 원본이 저장되지 않습니다.<br>그러나 실제 사용하는 아이디나 비밀번호를 사용하는 것은 비추천합니다.</p>
      
      <div id="kakao-signup-area" style="margin-bottom:16px;">
        <button type="button" id="btn-kakao-signup" class="btn-kakao" style="width:100%;">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="#381E1F" style="vertical-align:middle;margin-right:8px;">
            <path d="M12 3c-4.97 0-9 3.185-9 7.115 0 2.557 1.707 4.8 4.27 6.054-.188.702-.682 2.545-.78 2.94-.122.49.179.483.377.351.156-.104 2.48-1.685 3.486-2.37.53.076 1.077.116 1.647.116 4.97 0 9-3.185 9-7.115S16.97 3 12 3z"/>
          </svg>
          카카오로 3초 만에 시작하기
        </button>
        <div class="auth-divider">
          <span>또는 일반 회원가입</span>
        </div>
      </div>

      <form id="signup-form">
        <label class="field">
          <span>아이디</span>
          <input name="username" maxlength="20" required autocomplete="username" autofocus placeholder="영문, 숫자, _ (3~20자)">
        </label>
        <label class="field">
          <span>비밀번호</span>
          <input name="password" type="password" minlength="6" maxlength="50" required autocomplete="new-password" placeholder="6자 이상 입력">
        </label>
        <div class="signup-terms-notice">
          가입 시 폼림픽의 <a href="#privacy">개인정보처리방침</a>에 동의한 것으로 간주합니다.
        </div>
        <button style="width:100%;margin-top:12px;">가입 및 로그인</button>
      </form>
      <p class="small" style="text-align:center;margin-top:20px;">
        이미 계정이 있으신가요? <a href="#login">로그인하기</a>
      </p>
    </div>
  `;

  const btnKakaoSignup = document.querySelector('#btn-kakao-signup');
  if (btnKakaoSignup) {
    btnKakaoSignup.onclick = async () => {
      btnKakaoSignup.disabled = true;
      try {
        const res = await api('/auth/kakao/url');
        if (res.available && res.url) {
          location.href = res.url;
        } else {
          toast('카카오 로그인이 아직 서버에 설정되지 않았습니다.');
          btnKakaoSignup.disabled = false;
        }
      } catch (err) {
        toast('카카오 로그인 연결 실패: ' + err.message);
        btnKakaoSignup.disabled = false;
      }
    };
  }

  document.querySelector('#signup-form').onsubmit = async e => {
    e.preventDefault();
    const b = e.submitter;
    b.disabled = true;
    const f = new FormData(e.target);
    try {
      await api('/auth/signup', 'POST', {
        username: f.get('username'),
        password: f.get('password')
      });
      await checkAuth();
      toast('회원가입이 완료되었습니다!');
      location.hash = '';
    } catch (x) {
      toast(x.message);
      b.disabled = false;
    }
  };
}

function renderPrivacy() {
  window.scrollTo({ top: 0, behavior: 'smooth' });
  app.innerHTML = `
    <div class="panel privacy-panel">
      <a class="back" href="#">← 홈으로</a>
      <h1>개인정보처리방침</h1>
      <div class="privacy-date">시행일자: 2026년 9월 24일 · 최종 수정일: 2026년 10월 30일</div>

      <div class="privacy-notice-box">
        <strong>⚠️ [중요] 연습용 모의 데이터 입력 권장 안내</strong>
        폼림픽(Formlimpic)은 팬덤의 선착순 폼 신청 속도를 훈련·측정하는 모의 연습 비공식 팬 서비스(JUST FOR PRACTICE)입니다.<br>
        폼 제출 연습 시 실제 본인의 실명이나 실제 전화번호 대신 <strong>가상의 이름과 더미 번호(예: 홍길동, 010-0000-0000)</strong>를 입력하시는 것을 적극 권장합니다.
      </div>

      <div class="privacy-section">
        <h3>1. 수집하는 개인정보 항목 및 수집 방법</h3>
        <p>서비스 제공 및 선착순 폼 신청 모의 연습을 위해 아래의 최소한의 정보를 수집합니다.</p>
        <ul>
          <li><strong>회원가입 및 계정 관리 (필수)</strong>: 아이디, 비밀번호(BCrypt 단방향 암호화 저장), 자동 발급 고유 멤버십 코드</li>
          <li><strong>알림 기능 (선택)</strong>: 디스코드 웹훅(Discord Webhook) URL (마이페이지에서 등록 시)</li>
          <li><strong>폼 신청 모의 연습 시 (연습용 가상 데이터 권장)</strong>: 이름, 생년월일, 연락처(전화번호), 버블 닉네임</li>
          <li><strong>서비스 이용 과정에서 자동 생성·수집</strong>: 로그인 유지용 세션 쿠키(JSESSIONID), 접속 IP 주소(과도한 요청 차단에 사용), 신청 제출 일시(밀리초 단위)</li>
        </ul>
      </div>

      <div class="privacy-section">
        <h3>2. 개인정보의 처리 목적</h3>
        <p>수집한 정보는 다음 목적 이외의 용도로는 사용되지 않습니다.</p>
        <ul>
          <li><strong>회원 식별 및 로그인 유지</strong>: 계정 인증, 회원 전용 폼림픽 개설 및 마이페이지 신청 내역 관리</li>
          <li><strong>선착순 폼림픽 연습 결과 집계</strong>: 0.001초(밀리초) 단위 접수 순위 판정 및 결과표(순위·이름·멤버십코드) 출력</li>
          <li><strong>결과 알림 발송</strong>: 폼림픽 결과가 공개되면 회원이 등록한 디스코드 웹훅 채널로 최종 순위와 접수 기록 전송</li>
          <li><strong>서비스 보안 및 부정 이용 방지</strong>: 매크로 및 비정상 트래픽 감지·차단(요청 횟수 제한)</li>
        </ul>
      </div>

      <div class="privacy-section">
        <h3>3. 개인정보의 처리위탁 및 국외 이전</h3>
        <p>서비스 운영을 위해 아래 외부 서비스를 이용하고 있습니다.</p>
        <div class="table-wrap">
          <table class="privacy-table">
            <thead>
              <tr>
                <th>수탁자</th>
                <th>위탁 업무 및 목적</th>
                <th>정보 항목</th>
                <th>처리 및 보관 위치</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td><strong>Google Cloud Platform (GCP)</strong></td>
                <td>서버 호스팅, 접수 기록 파일 및 데이터베이스(PostgreSQL) 보관</td>
                <td>계정 정보, 폼 신청 데이터</td>
                <td>대한민국 (서울 리전 asia-northeast3)</td>
              </tr>
              <tr>
                <td><strong>Discord, Inc.</strong></td>
                <td>회원이 등록한 웹훅으로 결과 알림 발송</td>
                <td>최종 순위, 폼 제목, 멤버십 코드, 접수 시각, 신청자 이름</td>
                <td>미국 등 Discord 인프라</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <div class="privacy-section">
        <h3>4. 개인정보의 보관 및 파기</h3>
        <p>원칙적으로 개인정보는 수집 목적이 달성되거나 탈퇴 시 지체 없이 파기합니다.</p>
        <ul>
          <li><strong>회원 정보</strong>: 회원 탈퇴(삭제 요청) 또는 서비스 종료 시 파기합니다. 디스코드 웹훅 URL은 마이페이지에서 언제든 직접 삭제할 수 있습니다.</li>
          <li><strong>폼 신청 기록</strong>: 폼을 삭제하거나 삭제를 요청하시면 파기합니다. 서버 백업본에는 백업 보관 기간 동안 남아 있을 수 있습니다.</li>
          <li><strong>비밀번호 보안</strong>: 비밀번호는 복호화가 불가능한 강력한 단방향 해시 알고리즘(BCrypt)으로 암호화되어 저장되므로, 운영자 및 관리자를 포함한 그 누구도 원본 비밀번호를 열람할 수 없습니다.</li>
        </ul>
      </div>

      <div class="privacy-section">
        <h3>5. 개인정보의 제3자 제공</h3>
        <p>폼림픽은 이용자의 개인정보를 원칙적으로 외부에 제공하지 않습니다. 다만, 법령의 규정에 의거하거나 수사 목적으로 법령에 정해진 절차와 방법에 따라 수사기관의 적법한 요구가 있는 경우에 한하여 제공될 수 있습니다.</p>
      </div>

      <div class="privacy-section">
        <h3>6. 이용자의 권리와 행사 방법</h3>
        <ul>
          <li>이용자는 마이페이지에서 본인의 계정 정보와 참여 기록을 조회하고, 디스코드 웹훅 주소를 수정하거나 삭제할 수 있습니다.</li>
          <li>회원 탈퇴 및 저장된 데이터 삭제를 원하실 경우, 아래 개인정보 문의처로 이메일을 보내주시면 지체 없이 처리해 드립니다.</li>
        </ul>
      </div>

      <div class="privacy-section">
        <h3>7. 개인정보의 안전성 확보 조치</h3>
        <ul>
          <li><strong>비밀번호 암호화</strong>: 회원 비밀번호는 단방향 암호화(BCrypt)되어 저장 및 관리됩니다.</li>
          <li><strong>전송 구간 암호화</strong>: SSL/TLS 인증서를 적용하여 모든 네트워크 통신(HTTPS)을 암호화합니다. HTTP로 접속하면 HTTPS로 자동 전환됩니다.</li>
          <li><strong>비정상 트래픽 및 매크로 방어</strong>: 요청 횟수 제한 필터를 운용하여 비정상 연타 및 봇 트래픽을 자동 감지하고 차단합니다.</li>
          <li><strong>접근 통제</strong>: 애플리케이션과 데이터베이스는 서버 내부(로컬)에서만 접속할 수 있도록 설정되어 있어, 외부 인터넷에서 직접 접근할 수 없습니다.</li>
        </ul>
      </div>

      <div class="privacy-section">
        <h3>8. 인터넷 접속정보 및 쿠키(Cookie) 운용</h3>
        <ul>
          <li><strong>세션 쿠키 (JSESSIONID)</strong>: 로그인 상태 유지 및 안전한 세션 관리를 위해 사용되며, 로그아웃하거나 일정 시간 사용하지 않으면 만료됩니다.</li>
          <li>이용자는 웹 브라우저의 옵션 설정을 통해 쿠키 저장을 거부할 수 있으나, 이 경우 로그인이 필요한 일부 서비스 이용에 제한이 있을 수 있습니다.</li>
        </ul>
      </div>

      <div class="privacy-section">
        <h3>9. 개인정보 보호책임자 및 문의처</h3>
        <p>서비스 이용 중 발생하는 모든 개인정보 관련 문의, 의견 제시, 데이터 삭제 요청 등은 아래의 창구로 연락 주시면 신속하게 답변해 드리겠습니다.</p>
        <ul>
          <li><strong>운영자 / 책임자</strong>: 폼림픽 운영팀</li>
          <li><strong>문의 이메일</strong>: <a href="mailto:rescenedev0326@gmail.com" style="color:#ed52b6;font-weight:600;">rescenedev0326@gmail.com</a></li>
        </ul>
      </div>

      <div class="privacy-section">
        <h3>10. 권익침해 구제방법</h3>
        <p>개인정보 침해에 대한 피해구제, 상담 등이 필요하신 경우 아래 기관에 문의하실 수 있습니다.</p>
        <ul>
          <li>개인정보침해신고센터: (국번없이) 118 (<a href="https://privacy.kisa.or.kr" target="_blank" rel="noopener">privacy.kisa.or.kr</a>)</li>
          <li>개인정보분쟁조정위원회: 1833-6972 (<a href="https://www.kopico.go.kr" target="_blank" rel="noopener">www.kopico.go.kr</a>)</li>
          <li>대검찰청 사이버수사과: (국번없이) 1301 (<a href="https://www.spo.go.kr" target="_blank" rel="noopener">www.spo.go.kr</a>)</li>
          <li>경찰청 사이버수사국: (국번없이) 182 (<a href="https://ecrm.police.go.kr" target="_blank" rel="noopener">ecrm.police.go.kr</a>)</li>
        </ul>
      </div>

      <div class="privacy-section">
        <h3>11. 방침의 변경</h3>
        <p>이 개인정보처리방침은 2026년 9월 24일부터 적용되며, 법령 및 방침에 따른 변경 내용이 추가, 삭제 및 수정될 경우 서비스 공지사항 또는 본 페이지를 통해 신속하게 고지하겠습니다.</p>
      </div>
    </div>
  `;
}

async function renderMyPage(tab = 'submissions') {
  if (!currentUser) {
    location.hash = 'login';
    return;
  }
  const isAdmin = currentUser.role === 'ADMIN';

  app.innerHTML = `
    <div class="panel">
      <a class="back" href="#">← 홈으로</a>
      <h1>마이페이지</h1>
      <p><strong class="user-name">${esc(currentUser.username)}</strong>님의 회원 정보 및 폼림픽 내역입니다.${isAdmin ? ' <span class="admin-badge">👑 관리자</span>' : ''}</p>

      ${isAdmin ? `
        <div class="admin-card">
          <div class="admin-control-row" style="margin-top:0;">
            <div>
              <div class="eyebrow">ADMINISTRATION CONSOLE</div>
              <h2 style="margin:4px 0 4px;font-size:18px;">👑 관리자 전용 페이지</h2>
              <p class="small" style="margin:0;">회원 관리(승격·삭제·30일 복구), 삭제된 폼 복구 및 일괄 데이터 정리는 전용 관리자 페이지에서 수행할 수 있습니다.</p>
            </div>
            <a href="#admin" class="button">관리자 페이지 열기 →</a>
          </div>
        </div>
      ` : ''}

      <div class="membership-badge-card">
        <div class="eyebrow">MY MEMBERSHIP CODE</div>
        <div class="membership-code-text">${esc(currentUser.membershipCode)}</div>
        <p class="small" style="margin:4px 0 0;color:#8a4070;">
          회원가입 시 발급된 회원님만의 고유 멤버십 코드입니다.<br>
          어떤 폼림픽에 참여하든 별도 발급 없이 이 코드로 자동 접수됩니다.
        </p>
      </div>

      <div class="webhook-card">
        <div class="eyebrow">DISCORD NOTIFICATION</div>
        <h2 style="margin:6px 0 10px;font-size:18px;">디스코드 결과 알림 웹훅</h2>
        <p class="small" style="margin:0 0 8px;">참여한 폼림픽이 마감되면 최종 순위와 접수 기록을 디스코드 채널로 실시간 발송해 드립니다.</p>
        <form id="webhook-form">
          <div class="webhook-row">
            <input name="webhook" placeholder="https://discord.com/api/webhooks/..." value="${esc(currentUser.discordWebhookUrl || '')}">
            <button type="submit" class="secondary">저장</button>
            <button type="button" id="btn-test-webhook" class="secondary" style="background:#f9f9f9;">테스트 전송</button>
            <button type="button" id="btn-delete-webhook" class="btn-danger" style="display:${currentUser.discordWebhookUrl ? 'inline-block' : 'none'};">웹훅 제거</button>
          </div>
        </form>
      </div>

      <div class="tab-bar">
        <button type="button" class="tab-btn ${tab === 'submissions' ? 'active' : ''}" id="tab-submissions">내가 참여한 폼림픽</button>
        <button type="button" class="tab-btn ${tab === 'forms' ? 'active' : ''}" id="tab-forms">내가 만든 폼림픽</button>
      </div>

      <div id="tab-content">불러오는 중...</div>
    </div>
  `;

  const btnDeleteWebhook = document.querySelector('#btn-delete-webhook');
  if (btnDeleteWebhook) {
    btnDeleteWebhook.onclick = async () => {
      if (!confirm('등록된 디스코드 웹훅 알림을 제거하시겠습니까?')) return;
      btnDeleteWebhook.disabled = true;
      try {
        const res = await api('/my/webhook', 'DELETE');
        currentUser = res.user;
        document.querySelector('[name="webhook"]').value = '';
        btnDeleteWebhook.style.display = 'none';
        toast('디스코드 웹훅이 제거되었습니다.');
      } catch (err) {
        toast(err.message);
      } finally {
        btnDeleteWebhook.disabled = false;
      }
    };
  }

  document.querySelector('#webhook-form').onsubmit = async e => {
    e.preventDefault();
    const f = new FormData(e.target);
    const b = e.submitter;
    if (b) b.disabled = true;
    try {
      const res = await api('/my/webhook', 'PUT', { webhookUrl: f.get('webhook') });
      currentUser = res.user;
      if (btnDeleteWebhook) {
        btnDeleteWebhook.style.display = currentUser.discordWebhookUrl ? 'inline-block' : 'none';
      }
      toast('디스코드 웹훅 주소가 저장되었습니다.');
    } catch (err) {
      toast(err.message);
    } finally {
      if (b) b.disabled = false;
    }
  };

  document.querySelector('#btn-test-webhook').onclick = async e => {
    const btn = e.target;
    btn.disabled = true;
    const url = document.querySelector('[name="webhook"]').value.trim();
    try {
      const res = await api('/my/webhook/test', 'POST', { webhookUrl: url });
      toast(res.message);
    } catch (err) {
      toast(err.message);
    } finally {
      btn.disabled = false;
    }
  };

  document.querySelector('#tab-submissions').onclick = () => location.hash = 'my/submissions';
  document.querySelector('#tab-forms').onclick = () => location.hash = 'my/forms';

  const container = document.querySelector('#tab-content');

  if (tab === 'submissions') {
    const data = await api('/my/submissions');
    if (!data.submissions || data.submissions.length === 0) {
      container.innerHTML = '<div class="empty">참여한 폼림픽이 없습니다. 선착순 접수에 도전해보세요!</div>';
      return;
    }
    container.innerHTML = data.submissions.map(s => {
      const f = s.form;
      const r = s.receipt;
      const isExpired = now() >= Date.parse(f.expiresAt);
      return `
        <div class="sub-card">
          <div class="sub-card-header">
            <a class="sub-card-title" href="#form/${f.id}">${esc(f.title)}</a>
            <div style="display:flex;gap:6px;align-items:center;">
              <span class="badge">${phase(f)}</span>
              ${f.hasDelay ? '<span class="delay-badge" onclick="event.preventDefault();event.stopPropagation();openDelayModal();" title="대기열 딜레이 안내 보기">딜레이</span>' : ''}
              ${f.adminCreated ? '<span class="admin-badge">👑 관리자</span>' : ''}
            </div>
          </div>
          <p class="muted">
            접수 시각: ${date(r.receivedAt)}.${String(new Date(r.receivedAt).getMilliseconds()).padStart(3, '0')} (${r.early ? '조기 제출' : '정상'})
          </p>
          <dl class="summary" style="margin: 12px 0;">
            <dt>멤버십 코드</dt><dd><strong>${s.ticket.code}</strong></dd>
            <dt>신청 이름</dt><dd>${esc(r.name)}</dd>
            ${r.birthDate ? `<dt>생년월일</dt><dd>${esc(r.birthDate)}</dd>` : ''}
            ${r.lightstick ? `<dt>응원봉 실물(Ver.1) 소지 여부 (있으면O, 없으면 X)</dt><dd>${esc(r.lightstick)}</dd>` : ''}
            ${r.bubble ? `<dt>버블</dt><dd>${esc(r.bubble)}</dd>` : ''}
            <dt>최종 결과</dt>
            <dd>
              ${isExpired
                ? (s.rank > 0 ? `<span class="sub-rank">${s.rank}위</span>` : '결과 집계 중')
                : '<span class="muted">마감 후 결과 공개</span>'}
            </dd>
          </dl>
          <a class="small" href="#form/${f.id}">폼림픽 화면 보기 ↗</a>
        </div>
      `;
    }).join('');
  } else {
    const data = await api('/my/forms');
    const canCreate = !adminOnlyFormCreation || (currentUser && currentUser.role === 'ADMIN');
    if (!data.forms || data.forms.length === 0) {
      container.innerHTML = `<div class="empty">개설한 폼림픽이 없습니다. 새로운 폼림픽을 열어보세요! <br><br>${canCreate ? '<a class="button" href="#new">＋ 폼림픽 만들기</a>' : '<span class="badge">🔒 현재 관리자만 개설 가능</span>'}</div>`;
      return;
    }
    container.innerHTML = `
      <div style="text-align:right;margin-bottom:16px;">
        ${canCreate ? '<a class="button" href="#new">＋ 새 폼림픽 만들기</a>' : '<span class="badge" style="background:#fee2e2;color:#991b1b;padding:8px 12px;font-weight:600;">🔒 관리자 전용 개설 모드</span>'}
      </div>
      <div class="grid">
        ${data.forms.map(f => `
          <a class="card" href="#form/${f.id}">
            <div class="badge-row">
              <span class="badge">${phase(f)}</span>
              <div class="badge-group">
                ${f.hasDelay ? '<span class="delay-badge" onclick="event.preventDefault();event.stopPropagation();openDelayModal();" title="대기열 딜레이 안내 보기">딜레이</span>' : ''}
                ${f.adminCreated ? '<span class="admin-badge">👑 관리자</span>' : ''}
              </div>
            </div>
            <h2>${esc(f.title)}</h2>
            <p class="muted">신청 ${date(f.startsAt)}<br>마감 ${date(f.expiresAt)}</p>
            <span class="small">결과 및 답변 확인 ↗</span>
          </a>
        `).join('')}
      </div>
    `;
  }
}

function daysLeft(purgeAt) {
  if (!purgeAt) return 30;
  const ms = Date.parse(purgeAt) - now();
  return Math.max(0, Math.ceil(ms / 86400000));
}

async function renderAdminPage(tab = 'users') {
  if (!currentUser) {
    location.hash = 'login';
    return;
  }
  if (currentUser.role !== 'ADMIN') {
    toast('관리자 권한이 필요합니다.');
    location.hash = '';
    return;
  }

  app.innerHTML = `
    <div class="panel">
      <a class="back" href="#">← 홈으로</a>
      <h1>👑 관리자 페이지</h1>
      <p>회원 권한·삭제 관리, 삭제된 폼 복구(30일 보관) 및 운영 데이터 정리를 한곳에서 제어합니다.</p>

      <div class="tab-bar">
        <button type="button" class="tab-btn ${tab === 'users' ? 'active' : ''}" id="admin-tab-users">👥 회원 관리</button>
        <button type="button" class="tab-btn ${tab === 'forms' ? 'active' : ''}" id="admin-tab-forms">🗑️ 삭제된 폼 관리</button>
        <button type="button" class="tab-btn ${tab === 'settings' ? 'active' : ''}" id="admin-tab-settings">⚙️ 설정 및 일괄 정리</button>
      </div>

      <div id="admin-tab-body">불러오는 중...</div>
    </div>
  `;

  document.querySelector('#admin-tab-users').onclick = () => location.hash = 'admin/users';
  document.querySelector('#admin-tab-forms').onclick = () => location.hash = 'admin/forms';
  document.querySelector('#admin-tab-settings').onclick = () => location.hash = 'admin/settings';

  const body = document.querySelector('#admin-tab-body');

  if (tab === 'users') {
    const data = await api('/admin/users');
    const USER_PAGE_SIZE = 50;
    let viewMode = 'active';
    let usersObserver = null;

    body.innerHTML = `
      <div class="admin-kpi-grid">
        <div class="admin-kpi"><div class="small muted">활성 회원</div><div class="admin-kpi-val">${data.totalUsers}명</div></div>
        <div class="admin-kpi"><div class="small muted">관리자</div><div class="admin-kpi-val">${data.adminUsersCount}명</div></div>
        <div class="admin-kpi"><div class="small muted">디스코드 알림 연동</div><div class="admin-kpi-val">${data.webhookRegisteredCount}명</div></div>
        <div class="admin-kpi"><div class="small muted">카카오 가입</div><div class="admin-kpi-val">${data.kakaoUsersCount}명</div></div>
        <div class="admin-kpi"><div class="small muted">삭제 보관 (30일)</div><div class="admin-kpi-val">${data.deletedUsersCount}명</div></div>
      </div>

      <div class="admin-subtabs">
        <button type="button" class="subtab-btn active" id="subtab-active-users">활성 회원 (${data.totalUsers})</button>
        <button type="button" class="subtab-btn" id="subtab-deleted-users">🗑️ 삭제된 회원 · 30일 보관 (${data.deletedUsersCount})</button>
      </div>

      <div class="admin-users-toolbar">
        <input id="admin-user-search" placeholder="아이디 또는 멤버십 코드 검색" autocomplete="off">
        <select id="admin-user-filter">
          <option value="all">전체 보기</option>
          <option value="real">전체 보기 (실제 유저만)</option>
          <option value="admin">관리자만</option>
          <option value="webhook">디스코드 알림 등록</option>
          <option value="kakao">카카오 로그인</option>
        </select>
        <span class="small muted" id="admin-users-filtered-count"></span>
      </div>

      <div class="table-wrap admin-users-table-wrap" id="admin-users-scroll-wrap">
        <table>
          <thead id="admin-users-thead"></thead>
          <tbody id="admin-users-tbody"></tbody>
        </table>
        <div id="admin-users-sentinel" class="scroll-sentinel"></div>
      </div>
    `;

    const searchEl = body.querySelector('#admin-user-search');
    const filterEl = body.querySelector('#admin-user-filter');
    const scrollWrap = body.querySelector('#admin-users-scroll-wrap');
    const thead = body.querySelector('#admin-users-thead');
    const tbody = body.querySelector('#admin-users-tbody');
    const countEl = body.querySelector('#admin-users-filtered-count');
    const sentinel = body.querySelector('#admin-users-sentinel');
    const btnActive = body.querySelector('#subtab-active-users');
    const btnDeleted = body.querySelector('#subtab-deleted-users');

    const rowHtml = u => {
      if (viewMode === 'active') {
        const isRoot = (u.username || '').toLowerCase() === 'admin';
        const isMe = u.id === currentUser.id;
        let actions = '';
        if (isRoot) {
          actions = '<span class="small muted">기본 관리자</span>';
        } else if (isMe) {
          actions = '<span class="small muted">본인 계정</span>';
        } else {
          const roleBtn = u.role === 'ADMIN'
            ? `<button type="button" class="secondary btn-xs" data-act="demote" data-id="${u.id}" data-name="${esc(u.username)}">일반 전환</button>`
            : `<button type="button" class="secondary btn-xs" data-act="promote" data-id="${u.id}" data-name="${esc(u.username)}">👑 승격</button>`;
          actions = `${roleBtn} <button type="button" class="btn-danger btn-xs" data-act="del-user" data-id="${u.id}" data-name="${esc(u.username)}">삭제</button>`;
        }
        return `
          <tr>
            <td>
              <strong>${esc(u.username)}</strong>
              ${u.role === 'ADMIN' ? '<span class="admin-badge" style="margin-left:4px;">👑 관리자</span>' : ''}
              ${u.isKakao ? '<span class="kakao-mini-badge">카카오</span>' : ''}
            </td>
            <td><code>${esc(u.membershipCode || '')}</code></td>
            <td>${u.hasDiscordWebhook ? '<span class="status-ok">✅ 등록됨</span>' : '<span class="muted">미등록</span>'}</td>
            <td class="small muted">${u.createdAt ? date(u.createdAt) : '-'}</td>
            <td class="admin-row-actions">${actions}</td>
          </tr>
        `;
      }
      const dLeft = daysLeft(u.purgeAt);
      return `
        <tr>
          <td>
            <strong>${esc(u.username)}</strong>
            ${u.role === 'ADMIN' ? '<span class="admin-badge" style="margin-left:4px;">👑 관리자</span>' : ''}
            ${u.isKakao ? '<span class="kakao-mini-badge">카카오</span>' : ''}
          </td>
          <td><code>${esc(u.membershipCode || '')}</code></td>
          <td class="small muted">${u.deletedAt ? date(u.deletedAt) : '-'} <span class="dday-badge">D-${dLeft}</span></td>
          <td class="admin-row-actions">
            <button type="button" class="secondary btn-xs" data-act="restore-user" data-id="${u.id}" data-name="${esc(u.username)}">♻️ 복구</button>
            <button type="button" class="btn-danger btn-xs" data-act="purge-user" data-id="${u.id}" data-name="${esc(u.username)}">영구 삭제</button>
          </td>
        </tr>
      `;
    };

    const draw = () => {
      if (usersObserver) {
        usersObserver.disconnect();
        usersObserver = null;
      }
      const q = searchEl.value.trim().toLowerCase();
      const filter = filterEl.value;
      const source = viewMode === 'active' ? data.users : data.deletedUsers;
      const filtered = source.filter(u => {
        if (filter === 'real' && (u.username || '').startsWith('u_')) return false;
        if (filter === 'admin' && u.role !== 'ADMIN') return false;
        if (filter === 'webhook' && !u.hasDiscordWebhook) return false;
        if (filter === 'kakao' && !u.isKakao) return false;
        if (!q) return true;
        return (u.username || '').toLowerCase().includes(q)
          || (u.membershipCode || '').toLowerCase().includes(q);
      });

      countEl.textContent = `총 ${filtered.length}명`;
      thead.innerHTML = viewMode === 'active'
        ? '<tr><th>아이디</th><th>멤버십 코드</th><th>디스코드 알림</th><th>가입일시 (KST)</th><th>관리</th></tr>'
        : '<tr><th>아이디</th><th>멤버십 코드</th><th>삭제일시 · 복구 기한</th><th>관리</th></tr>';

      if (!filtered.length) {
        tbody.innerHTML = viewMode === 'active'
          ? '<tr><td colspan="5" class="muted" style="text-align:center;padding:20px;">조건에 맞는 회원이 없습니다.</td></tr>'
          : '<tr><td colspan="4" class="muted" style="text-align:center;padding:20px;">삭제 보관 중인 회원이 없습니다.</td></tr>';
        sentinel.style.display = 'none';
        return;
      }

      tbody.innerHTML = '';
      scrollWrap.scrollTop = 0;
      let shown = 0;

      const appendBatch = () => {
        if (shown >= filtered.length) {
          sentinel.style.display = 'none';
          if (usersObserver) { usersObserver.disconnect(); usersObserver = null; }
          return;
        }
        const nextSlice = filtered.slice(shown, shown + USER_PAGE_SIZE);
        tbody.insertAdjacentHTML('beforeend', nextSlice.map(rowHtml).join(''));
        shown += nextSlice.length;

        if (shown >= filtered.length) {
          sentinel.style.display = 'none';
          if (usersObserver) { usersObserver.disconnect(); usersObserver = null; }
        } else {
          sentinel.style.display = 'block';
          sentinel.textContent = `스크롤하여 더 보기 (${shown} / ${filtered.length})`;
        }
      };

      appendBatch();

      if (shown < filtered.length) {
        usersObserver = new IntersectionObserver(entries => {
          if (entries.some(e => e.isIntersecting) && document.body.contains(sentinel)) {
            appendBatch();
          }
        }, { root: scrollWrap, rootMargin: '180px' });
        usersObserver.observe(sentinel);
      }
    };

    tbody.onclick = async e => {
      const btn = e.target.closest('button[data-act]');
      if (!btn) return;
      const act = btn.dataset.act;
      const uid = btn.dataset.id;
      const uname = btn.dataset.name;
      btn.disabled = true;
      try {
        if (act === 'promote') {
          if (!confirm(`'${uname}' 회원을 관리자로 승격하시겠습니까?`)) { btn.disabled = false; return; }
          await api(`/admin/users/${uid}/role`, 'PUT', { role: 'ADMIN' });
          toast(`'${uname}' 회원이 관리자로 승격되었습니다.`);
        } else if (act === 'demote') {
          if (!confirm(`'${uname}' 회원의 관리자 권한을 해제하시겠습니까?`)) { btn.disabled = false; return; }
          await api(`/admin/users/${uid}/role`, 'PUT', { role: 'USER' });
          toast(`'${uname}' 회원이 일반 회원으로 전환되었습니다.`);
        } else if (act === 'del-user') {
          if (!confirm(`'${uname}' 계정을 삭제하시겠습니까?\n삭제 후 30일간 휴지통에 보관되며 언제든 복구할 수 있습니다.`)) { btn.disabled = false; return; }
          await api(`/admin/users/${uid}`, 'DELETE');
          toast(`'${uname}' 계정이 삭제 보관함으로 이동되었습니다. (30일간 복구 가능)`);
        } else if (act === 'restore-user') {
          await api(`/admin/users/${uid}/restore`, 'POST');
          toast(`'${uname}' 계정이 정상 복구되었습니다.`);
        } else if (act === 'purge-user') {
          if (!confirm(`'${uname}' 계정을 영구 삭제하시겠습니까?\n영구 삭제 후에는 복구할 수 없습니다.`)) { btn.disabled = false; return; }
          await api(`/admin/users/${uid}/purge`, 'DELETE');
          toast(`'${uname}' 계정이 영구 삭제되었습니다.`);
        }
        const refreshed = await api('/admin/users');
        Object.assign(data, refreshed);
        body.querySelectorAll('.admin-kpi-val')[0].textContent = `${data.totalUsers}명`;
        body.querySelectorAll('.admin-kpi-val')[1].textContent = `${data.adminUsersCount}명`;
        body.querySelectorAll('.admin-kpi-val')[2].textContent = `${data.webhookRegisteredCount}명`;
        body.querySelectorAll('.admin-kpi-val')[3].textContent = `${data.kakaoUsersCount}명`;
        body.querySelectorAll('.admin-kpi-val')[4].textContent = `${data.deletedUsersCount}명`;
        btnActive.textContent = `활성 회원 (${data.totalUsers})`;
        btnDeleted.textContent = `🗑️ 삭제된 회원 · 30일 보관 (${data.deletedUsersCount})`;
        draw();
      } catch (err) {
        toast(err.message);
        btn.disabled = false;
      }
    };

    btnActive.onclick = () => {
      viewMode = 'active';
      btnActive.classList.add('active');
      btnDeleted.classList.remove('active');
      draw();
    };
    btnDeleted.onclick = () => {
      viewMode = 'deleted';
      btnDeleted.classList.add('active');
      btnActive.classList.remove('active');
      draw();
    };
    searchEl.oninput = () => draw();
    filterEl.onchange = () => draw();
    draw();
  } else if (tab === 'forms') {
    const data = await api('/admin/forms/deleted');
    const FORM_PAGE_SIZE = 50;
    let formsObserver = null;

    body.innerHTML = `
      <div class="notice" style="margin-bottom:16px;">
        삭제된 폼림픽은 삭제 시점으로부터 <strong>30일 동안</strong> 모든 접수·순위 기록과 함께 보관되며, 복구 시 즉시 사이트 목록과 결과표에 다시 나타납니다.
      </div>
      <div class="admin-users-toolbar">
        <input id="admin-deleted-form-search" placeholder="삭제된 폼 제목 검색" autocomplete="off">
        <span class="small muted" id="admin-deleted-forms-count"></span>
      </div>
      <div class="table-wrap admin-users-table-wrap" id="admin-forms-scroll-wrap">
        <table>
          <thead>
            <tr><th>폼 제목</th><th>참여자</th><th>마감일시 (KST)</th><th>삭제일시 · 복구 기한</th><th>관리</th></tr>
          </thead>
          <tbody id="admin-deleted-forms-tbody"></tbody>
        </table>
        <div id="admin-forms-sentinel" class="scroll-sentinel"></div>
      </div>
    `;

    const searchEl = body.querySelector('#admin-deleted-form-search');
    const scrollWrap = body.querySelector('#admin-forms-scroll-wrap');
    const tbody = body.querySelector('#admin-deleted-forms-tbody');
    const countEl = body.querySelector('#admin-deleted-forms-count');
    const sentinel = body.querySelector('#admin-forms-sentinel');

    const formRowHtml = f => {
      const dLeft = daysLeft(f.purgeAt);
      return `
        <tr>
          <td><strong>${esc(f.title)}</strong></td>
          <td>${f.submissions}명</td>
          <td class="small muted">${f.expiresAt ? date(f.expiresAt) : '-'}</td>
          <td class="small muted">${f.deletedAt ? date(f.deletedAt) : '-'} <span class="dday-badge">D-${dLeft}</span></td>
          <td class="admin-row-actions">
            <button type="button" class="secondary btn-xs" data-act="restore-form" data-id="${f.id}" data-title="${esc(f.title)}">♻️ 복구</button>
            <button type="button" class="btn-danger btn-xs" data-act="purge-form" data-id="${f.id}" data-title="${esc(f.title)}">영구 삭제</button>
          </td>
        </tr>
      `;
    };

    const draw = () => {
      if (formsObserver) {
        formsObserver.disconnect();
        formsObserver = null;
      }
      const q = searchEl.value.trim().toLowerCase();
      const filtered = data.deletedForms.filter(f => !q || (f.title || '').toLowerCase().includes(q));
      countEl.textContent = `총 ${filtered.length}개 보관 중`;

      if (!filtered.length) {
        tbody.innerHTML = '<tr><td colspan="5" class="muted" style="text-align:center;padding:24px;">삭제 보관 중인 폼림픽이 없습니다.</td></tr>';
        sentinel.style.display = 'none';
        return;
      }

      tbody.innerHTML = '';
      scrollWrap.scrollTop = 0;
      let shown = 0;

      const appendBatch = () => {
        if (shown >= filtered.length) {
          sentinel.style.display = 'none';
          if (formsObserver) { formsObserver.disconnect(); formsObserver = null; }
          return;
        }
        const nextSlice = filtered.slice(shown, shown + FORM_PAGE_SIZE);
        tbody.insertAdjacentHTML('beforeend', nextSlice.map(formRowHtml).join(''));
        shown += nextSlice.length;

        if (shown >= filtered.length) {
          sentinel.style.display = 'none';
          if (formsObserver) { formsObserver.disconnect(); formsObserver = null; }
        } else {
          sentinel.style.display = 'block';
          sentinel.textContent = `스크롤하여 더 보기 (${shown} / ${filtered.length})`;
        }
      };

      appendBatch();

      if (shown < filtered.length) {
        formsObserver = new IntersectionObserver(entries => {
          if (entries.some(e => e.isIntersecting) && document.body.contains(sentinel)) {
            appendBatch();
          }
        }, { root: scrollWrap, rootMargin: '180px' });
        formsObserver.observe(sentinel);
      }
    };

    tbody.onclick = async e => {
      const btn = e.target.closest('button[data-act]');
      if (!btn) return;
      const act = btn.dataset.act;
      const fid = btn.dataset.id;
      const title = btn.dataset.title;
      btn.disabled = true;
      try {
        if (act === 'restore-form') {
          await api(`/admin/forms/${fid}/restore`, 'POST');
          toast(`'${title}' 폼림픽이 복구되었습니다!`);
        } else if (act === 'purge-form') {
          if (!confirm(`'${title}' 폼림픽을 영구 삭제하시겠습니까?\n관련된 모든 제출 내역이 영구 삭제되며 복구할 수 없습니다.`)) { btn.disabled = false; return; }
          await api(`/admin/forms/${fid}/purge`, 'DELETE');
          toast(`'${title}' 폼림픽이 영구 삭제되었습니다.`);
        }
        const refreshed = await api('/admin/forms/deleted');
        Object.assign(data, refreshed);
        draw();
      } catch (err) {
        toast(err.message);
        btn.disabled = false;
      }
    };

    searchEl.oninput = () => draw();
    draw();
  } else {
    const [usersData, formsData] = await Promise.all([api('/admin/users'), api('/admin/forms/deleted')]);

    body.innerHTML = `
      <div class="admin-card" style="margin-top:0;">
        <div class="eyebrow">FORM CREATION POLICY</div>
        <h2 style="margin:6px 0 8px;font-size:18px;">폼림픽 개설 권한 설정</h2>
        <div class="admin-control-row">
          <div>
            <div class="small" id="admin-status-desc">
              ${adminOnlyFormCreation ? '🔒 현재 <strong>관리자만</strong> 새 폼림픽을 만들 수 있습니다.' : '🔓 현재 <strong>모든 회원</strong>이 자유롭게 폼림픽을 만들 수 있습니다.'}
            </div>
          </div>
          <button type="button" id="btn-toggle-creation" class="${adminOnlyFormCreation ? 'btn-toggle-on' : 'btn-toggle-off'}">
            ${adminOnlyFormCreation ? '🔒 관리자 전용 [ON]' : '🔓 전체 개설 허용 [OFF]'}
          </button>
        </div>
      </div>

      <div class="webhook-card">
        <div class="eyebrow">BULK CLEANUP · 30-DAY SAFE SOFT DELETE</div>
        <h2 style="margin:6px 0 8px;font-size:18px;">🧹 운영 데이터 일괄 정리</h2>
        <p class="small muted" style="margin:0 0 16px;">정리된 계정과 폼은 즉시 영구 파기되지 않고 <strong>30일간 보관함</strong>으로 이동하여 언제든 복구할 수 있습니다.</p>

        <div class="admin-control-row" style="padding:14px 0;border-top:1px solid #eee;">
          <div>
            <strong>소규모 마감 폼 일괄 정리 (참여자 3명 이하)</strong>
            <div class="small muted" style="margin-top:4px;">
              현재 마감된 폼 중 참여자 3명 이하인 폼: <strong id="small-forms-count">${formsData.smallClosedFormsCount}개</strong> (진행 중·예정 폼은 제외)
            </div>
          </div>
          <button type="button" id="btn-cleanup-small-forms" class="btn-danger btn-sm" ${formsData.smallClosedFormsCount === 0 ? 'disabled' : ''}>
            3명 이하 마감 폼 정리 (${formsData.smallClosedFormsCount}개)
          </button>
        </div>

        <div class="admin-control-row" style="padding:14px 0;border-top:1px solid #eee;">
          <div>
            <strong>미참여 부하테스트 계정(<code>u_*</code>) 일괄 정리</strong>
            <div class="small muted" style="margin-top:4px;">
              현재 활성 폼에 참여 내역이 없는 <code>u_</code> 시작 부하테스트 계정: <strong id="idle-u-count">${usersData.idleLoadtestUsersCount}명</strong>
            </div>
          </div>
          <button type="button" id="btn-cleanup-loadtest-users" class="btn-danger btn-sm" ${usersData.idleLoadtestUsersCount === 0 ? 'disabled' : ''}>
            미참여 u_ 계정 정리 (${usersData.idleLoadtestUsersCount}명)
          </button>
        </div>
      </div>
    `;

    body.querySelector('#btn-toggle-creation').onclick = async e => {
      const btn = e.currentTarget;
      btn.disabled = true;
      try {
        const res = await api('/admin/settings/form-creation', 'PUT', { adminOnly: !adminOnlyFormCreation });
        adminOnlyFormCreation = !!res.adminOnlyFormCreation;
        toast(adminOnlyFormCreation ? '폼림픽 개설이 관리자 전용으로 설정되었습니다.' : '모든 회원이 폼림픽을 개설할 수 있도록 허용되었습니다.');
        await renderAdminPage('settings');
      } catch (err) {
        toast(err.message);
        btn.disabled = false;
      }
    };

    body.querySelector('#btn-cleanup-small-forms').onclick = async e => {
      const btn = e.currentTarget;
      if (!confirm('마감된 폼 중 참여자가 3명 이하인 폼을 모두 정리하시겠습니까?\n정리된 폼은 30일간 [삭제된 폼 관리] 탭에서 복구할 수 있습니다.')) return;
      btn.disabled = true;
      try {
        const res = await api('/admin/cleanup/small-forms', 'POST', { maxParticipants: 3 });
        toast(`참여자 3명 이하 마감 폼 ${res.deletedCount}개가 정리되었습니다. (30일간 복구 가능)`);
        await renderAdminPage('settings');
      } catch (err) {
        toast(err.message);
        btn.disabled = false;
      }
    };

    body.querySelector('#btn-cleanup-loadtest-users').onclick = async e => {
      const btn = e.currentTarget;
      if (!confirm('현재 활성 폼에 참여 중이지 않은 u_ 부하테스트 계정을 모두 정리하시겠습니까?\n정리된 계정은 30일간 [회원 관리 > 삭제된 회원]에서 복구할 수 있습니다.')) return;
      btn.disabled = true;
      try {
        const res = await api('/admin/cleanup/loadtest-users', 'POST');
        toast(`미참여 u_ 부하테스트 계정 ${res.deletedCount}명이 정리되었습니다. (30일간 복구 가능)`);
        await renderAdminPage('settings');
      } catch (err) {
        toast(err.message);
        btn.disabled = false;
      }
    };
  }
}

async function renderHome() {
  const data = await api('/forms');
  const canCreate = !adminOnlyFormCreation || (currentUser && currentUser.role === 'ADMIN');
  const currentNow = now();
  const openForms = data.forms
    .filter(f => currentNow < Date.parse(f.expiresAt))
    .sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));
  const closedForms = data.forms
    .filter(f => currentNow >= Date.parse(f.expiresAt))
    .sort((a, b) => Date.parse(b.expiresAt) - Date.parse(a.expiresAt));

  const cardHtml = f => `
    <a class="card" href="#form/${f.id}">
      <div class="badge-row">
        <span class="badge">${phase(f)}</span>
        <div class="badge-group">
          ${f.hasDelay ? '<span class="delay-badge" onclick="event.preventDefault();event.stopPropagation();openDelayModal();" title="대기열 딜레이 안내 보기">딜레이</span>' : ''}
          ${f.adminCreated ? '<span class="admin-badge">👑 관리자</span>' : ''}
        </div>
      </div>
      <h2>${esc(f.title)}</h2>
      <p class="muted">신청 ${date(f.startsAt)}<br>마감 ${date(f.expiresAt)}</p>
      <span class="small">${currentNow >= Date.parse(f.expiresAt) ? '결과 확인하기 ↗' : '폼림픽 참여하기 ↗'}</span>
    </a>
  `;

  app.innerHTML = `
    <section class="hero">
      <div>
        <div class="eyebrow">THE PERFECT TIMING · RESCENE</div>
        <h1>리센느 사전 녹화 신청,<br>폼림픽으로 연습하세요.</h1>
        <p>미리 작성하고, 원하는 순간에 제출하세요.<br>접수 시간부터 최종 순위까지 한눈에 확인할 수 있어요.</p>
      </div>
      <img src="/hero.jpg" class="hero-art" alt="리센느">
    </section>
    <div class="notice">연습용 서비스입니다. 이름과 연락처에는 반드시 가상 정보를 입력하세요.</div>
    <div class="section-head home-tabs-head">
      <div class="home-tabs" data-active="${homeTab}">
        <button type="button" class="home-tab-btn ${homeTab === 'open' ? 'active' : ''}" id="home-tab-open">
          진행 중인 폼림픽 <span class="tab-count">${openForms.length}</span>
        </button>
        <button type="button" class="home-tab-btn ${homeTab === 'closed' ? 'active' : ''}" id="home-tab-closed">
          마감된 폼림픽 <span class="tab-count">${closedForms.length}</span>
        </button>
        <span class="home-tab-indicator" aria-hidden="true"></span>
      </div>
      ${canCreate ? '<a class="button" href="#new">＋ 폼림픽 만들기</a>' : '<span class="badge" style="background:#fee2e2;color:#991b1b;padding:8px 12px;font-weight:600;">🔒 관리자 전용 개설 모드</span>'}
    </div>
    <div id="home-list-area"></div>
  `;

  const CLOSED_PAGE_SIZE = 20;
  let closedQuery = '';
  let closedShown = 0;
  let closedObserver = null;
  const area = document.querySelector('#home-list-area');
  const tabsWrap = document.querySelector('.home-tabs');
  const btnOpen = document.querySelector('#home-tab-open');
  const btnClosed = document.querySelector('#home-tab-closed');

  const stopObserver = () => {
    if (closedObserver) {
      closedObserver.disconnect();
      closedObserver = null;
    }
  };

  const drawList = () => {
    stopObserver();
    tabsWrap.dataset.active = homeTab;
    btnOpen.classList.toggle('active', homeTab === 'open');
    btnClosed.classList.toggle('active', homeTab === 'closed');

    if (homeTab === 'open') {
      if (openForms.length === 0) {
        area.innerHTML = `
          <div class="empty">
            현재 진행 중이거나 오픈 예정인 폼림픽이 없습니다.<br>
            ${closedForms.length ? `<div style="margin-top:12px;"><button type="button" class="secondary btn-sm" id="btn-jump-closed">마감된 폼림픽 결과 보기 (${closedForms.length}) →</button></div>` : ''}
          </div>
        `;
        const jumpBtn = area.querySelector('#btn-jump-closed');
        if (jumpBtn) jumpBtn.onclick = () => { homeTab = 'closed'; drawList(); };
      } else {
        area.innerHTML = `<div class="grid">${openForms.map(cardHtml).join('')}</div>`;
      }
      return;
    }

    area.innerHTML = `
      ${closedForms.length > 6 ? `
        <div class="home-search-bar">
          <input id="closed-form-search" value="${esc(closedQuery)}" placeholder="마감된 폼림픽 제목 검색..." autocomplete="off">
        </div>
      ` : ''}
      <div id="closed-grid-wrap"></div>
      <div id="closed-sentinel" class="scroll-sentinel"></div>
    `;

    const gridWrap = area.querySelector('#closed-grid-wrap');
    const sentinel = area.querySelector('#closed-sentinel');
    const searchInput = area.querySelector('#closed-form-search');

    const renderClosedFiltered = () => {
      stopObserver();
      const q = closedQuery.trim().toLowerCase();
      const filtered = closedForms.filter(f => !q || (f.title || '').toLowerCase().includes(q));
      closedShown = 0;

      if (!filtered.length) {
        gridWrap.innerHTML = '<div class="empty">마감된 폼림픽이 없습니다.</div>';
        sentinel.style.display = 'none';
        return;
      }

      gridWrap.innerHTML = '<div class="grid"></div>';
      const grid = gridWrap.querySelector('.grid');

      const appendBatch = () => {
        if (closedShown >= filtered.length) {
          sentinel.style.display = 'none';
          stopObserver();
          return;
        }
        const nextSlice = filtered.slice(closedShown, closedShown + CLOSED_PAGE_SIZE);
        grid.insertAdjacentHTML('beforeend', nextSlice.map(cardHtml).join(''));
        closedShown += nextSlice.length;

        if (closedShown >= filtered.length) {
          sentinel.style.display = 'none';
          stopObserver();
        } else {
          sentinel.style.display = 'block';
          sentinel.textContent = `스크롤하여 더 보기 (${closedShown} / ${filtered.length})`;
        }
      };

      appendBatch();

      if (closedShown < filtered.length) {
        closedObserver = new IntersectionObserver(entries => {
          if (entries.some(e => e.isIntersecting) && document.body.contains(sentinel)) {
            appendBatch();
          }
        }, { rootMargin: '240px' });
        closedObserver.observe(sentinel);
      }
    };

    if (searchInput) {
      searchInput.oninput = e => {
        closedQuery = e.target.value;
        renderClosedFiltered();
      };
    }

    renderClosedFiltered();
  };

  btnOpen.onclick = () => { homeTab = 'open'; drawList(); };
  btnClosed.onclick = () => { homeTab = 'closed'; drawList(); };
  drawList();
}

function bubblePrompt(f) {
  const days = (f && f.bubbleDays > 0) ? f.bubbleDays : 50;
  const member = f && f.bubbleMember ? f.bubbleMember.trim() : '';
  return member ? `버블 1인 ${days}일 이상 (${member})` : `버블 1인 ${days}일 이상 *멤버 무관*`;
}

function renderCreate() {
  app.innerHTML = `
    <div class="panel">
      <a class="back" href="#">← 목록으로</a>
      <h1>폼림픽 만들기</h1>
      <p>신청 시작 10분 전부터 폼을 작성할 수 있어요.</p>
      <form id="create">
        <label class="field">
          <span>제목</span>
          <input name="title" maxlength="120" required placeholder="예: 5시 정각 폼림픽 연습">
        </label>
        <label class="field">
          <span>내용</span>
          <textarea name="content" maxlength="10000" required placeholder="폼림픽 안내를 적어주세요."></textarea>
        </label>
        <div class="dates">
          <label class="field">
            <span>신청 시작 · 기기 현지 시간</span>
            <input name="start" type="datetime-local" required>
          </label>
          <label class="field">
            <span>신청 마감 · 기기 현지 시간</span>
            <input name="end" type="datetime-local" required>
          </label>
        </div>
        <label class="checkbox-field">
          <input name="hasLightstick" type="checkbox">
          <span>응원봉 실물(Ver.1) 소지 여부 (있으면O, 없으면 X) 질문 포함</span>
        </label>
        <p class="small muted" style="margin-top:-2px;margin-bottom:14px;">체크 시 폼 신청 시 응원봉 실물(Ver.1) 소지 여부 (있으면O, 없으면 X) 입력란이 추가됩니다.</p>
        <label class="checkbox-field">
          <input name="hasBubble" id="has-bubble-chk" type="checkbox">
          <span>버블(Bubble) 항목 추가</span>
        </label>
        <p class="small muted" style="margin-top:-2px;margin-bottom:14px;">체크 시 폼 신청 시 마지막에 버블 인증 체크란이 추가됩니다.</p>
        <div id="bubble-options" class="bubble-options-box" style="display:none;">
          <div class="bubble-options-grid">
            <label class="field" style="margin:0;">
              <span>구독 일수</span>
              <div style="display:flex;align-items:center;gap:8px;">
                <input name="bubbleDays" id="bubble-days-input" type="number" min="1" max="9999" value="50" style="width:100px;">
                <span class="small">일 이상</span>
              </div>
            </label>
            <label class="field" style="margin:0;">
              <span>멤버 선택 (선택 안 함 시 *멤버 무관*)</span>
              <select name="bubbleMemberSelect" id="bubble-member-select">
                <option value="">선택 안 함 (*멤버 무관*)</option>
                <option value="원이">원이</option>
                <option value="리브">리브</option>
                <option value="미나미">미나미</option>
                <option value="메이">메이</option>
                <option value="제나">제나</option>
                <option value="_custom">직접 입력</option>
              </select>
              <input name="bubbleMemberCustom" id="bubble-member-custom" maxlength="30" placeholder="멤버 이름 직접 입력" style="display:none;margin-top:8px;">
            </label>
          </div>
          <div class="small muted" style="margin-top:10px;">
            표시 문구 미리보기: <strong id="bubble-preview-text" style="color:#202126;">버블 1인 50일 이상 *멤버 무관*</strong>
          </div>
        </div>
        <label class="checkbox-field">
          <input name="hasDelay" type="checkbox" checked>
          <span style="display:inline-flex;align-items:center;gap:6px;">
            <span>딜레이 추가</span>
            <span class="delay-help-btn" onclick="event.preventDefault();event.stopPropagation();openDelayModal();" role="button" tabindex="0" aria-label="딜레이 안내 보기" title="대기열 딜레이 안내 보기">?</span>
          </span>
        </label>
        <p class="small muted" style="margin-top:-2px;margin-bottom:18px;">체크 시 대기열 트래픽 및 네트워크 응답 지연(70ms~420ms)을 시뮬레이션합니다.</p>
        <div class="notice">신청 시각 이전 제출은 정상 신청자 뒤에 배정됩니다. 마감 후 이름·멤버십 코드·순위·접수 시각이 공개됩니다.</div>
        <button>폼림픽 생성하기</button>
      </form>
    </div>
  `;

  const hasBubbleChk = document.querySelector('#has-bubble-chk');
  const bubbleOptions = document.querySelector('#bubble-options');
  const bubbleDaysInput = document.querySelector('#bubble-days-input');
  const bubbleMemberSelect = document.querySelector('#bubble-member-select');
  const bubbleMemberCustom = document.querySelector('#bubble-member-custom');
  const bubblePreview = document.querySelector('#bubble-preview-text');

  const resolveBubbleMember = () => {
    if (!bubbleMemberSelect) return '';
    if (bubbleMemberSelect.value === '_custom') return (bubbleMemberCustom?.value || '').trim();
    return bubbleMemberSelect.value;
  };
  const updateBubblePreview = () => {
    if (bubbleMemberCustom) {
      bubbleMemberCustom.style.display = bubbleMemberSelect.value === '_custom' ? 'block' : 'none';
    }
    const days = parseInt(bubbleDaysInput?.value || '50', 10) || 50;
    if (bubblePreview) {
      bubblePreview.textContent = bubblePrompt({ bubbleDays: days, bubbleMember: resolveBubbleMember() });
    }
  };
  if (hasBubbleChk && bubbleOptions) {
    hasBubbleChk.onchange = () => {
      bubbleOptions.style.display = hasBubbleChk.checked ? 'block' : 'none';
    };
    bubbleDaysInput?.addEventListener('input', updateBubblePreview);
    bubbleMemberSelect?.addEventListener('change', updateBubblePreview);
    bubbleMemberCustom?.addEventListener('input', updateBubblePreview);
  }

  document.querySelector('#create').onsubmit = async e => {
    e.preventDefault();
    const b = e.submitter;
    b.disabled = true;
    const f = new FormData(e.target);
    try {
      const r = await api('/forms', 'POST', {
        title: f.get('title'),
        content: f.get('content'),
        startsAt: new Date(f.get('start')).toISOString(),
        expiresAt: new Date(f.get('end')).toISOString(),
        hasLightstick: f.get('hasLightstick') === 'on',
        hasBubble: f.get('hasBubble') === 'on',
        bubbleDays: parseInt(f.get('bubbleDays') || '50', 10) || 50,
        bubbleMember: resolveBubbleMember(),
        hasDelay: f.get('hasDelay') === 'on'
      });
      location.hash = 'form/' + r.id;
    } catch (x) {
      toast(x.message);
      b.disabled = false;
    }
  };
}

async function renderDetail(id) {
  const d = await api('/forms/' + id);
  const f = d.form;
  const isAdmin = currentUser && currentUser.role === 'ADMIN';

  app.innerHTML = `
    <div class="panel">
      <div class="form-header-actions">
        <a class="back" href="#">← 전체 폼림픽</a>
        ${isAdmin ? `<button type="button" id="btn-delete-form" class="btn-danger btn-sm">🗑️ 폼림픽 삭제</button>` : ''}
      </div>
      <div class="badge-row">
        <span class="badge" id="phase">${phase(f)}</span>
        <div class="badge-group">
          ${f.hasDelay ? '<span class="delay-badge" onclick="event.preventDefault();event.stopPropagation();openDelayModal();" title="대기열 딜레이 안내 보기">딜레이</span>' : ''}
          ${f.adminCreated ? '<span class="admin-badge">👑 관리자</span>' : ''}
        </div>
      </div>
      <h1>${esc(f.title)}</h1>
      <div class="content">${esc(f.content)}</div>
      <hr>
      <p>신청 시작 ${date(f.startsAt)}<br>신청 마감 ${date(f.expiresAt)}<br><span class="small">한국 시간(KST) 기준</span></p>
      <div class="notice">
        📌 <strong>폼림픽 참여 안내</strong><br>
        • 신청 시작 10분 전부터 폼을 미리 작성할 수 있습니다.<br>
        • <strong>신청 시각 이전 제출(조기 제출)은 정상 신청자 뒤에 배정</strong>되니 시작 시각에 맞춰 제출하세요.<br>
        • 신청 마감 시간에 최종 순위가 공개됩니다. 마이페이지에서 디스코드 웹훅을 등록할 시 알림이 발송됩니다.<br>
        • 연습용 서비스이므로 실제 개인정보 대신 가상 정보를 입력하세요.
      </div>
      <button id="enter"></button>
      <section id="mine"></section>
      <section id="results"></section>
    </div>
  `;

  if (isAdmin) {
    const delBtn = document.querySelector('#btn-delete-form');
    if (delBtn) {
      delBtn.onclick = async () => {
        if (!confirm(`'${f.title}' 폼림픽을 삭제하시겠습니까?\n삭제 후 30일 동안 관리자 페이지에서 언제든 복구할 수 있습니다.`)) return;
        delBtn.disabled = true;
        try {
          await api('/forms/' + id, 'DELETE');
          toast('폼림픽이 삭제 보관함으로 이동되었습니다. (30일간 복구 가능)');
          location.hash = '';
        } catch (err) {
          toast(err.message);
          delBtn.disabled = false;
        }
      };
    }
  }

  const b = document.querySelector('#enter');
  b.onclick = () => {
    if (!currentUser && !d.mine) {
      toast('신청을 위해 먼저 로그인해주세요.');
      location.hash = 'login';
      return;
    }
    if (d.mine) showMine(d.mine);
    else location.hash = 'submit/' + id;
  };
  const PAGE = 100;
  const rowHtml = r => `
    <tr>
      <td>${r.rank}</td>
      <td>${esc(maskName(r.name))}</td>
      <td>${r.membershipCode}</td>
      <td title="${esc(date(r.receivedAt))}">${time(r.receivedAt)}</td>
      <td>${r.early ? '조기 제출' : '정상'}</td>
    </tr>
  `;
  const renderResults = page => {
    const el = document.querySelector('#results');
    el.innerHTML = `
      <h2 class="top-space">최종 순위</h2>
      ${page.mine ? `<p>나의 순위: <span class="sub-rank">${page.mine.rank}위</span> / 총 ${page.total}명 (${time(page.mine.receivedAt)}, ${page.mine.early ? '조기 제출' : '정상'})</p>` : ''}
      <p class="small">같은 밀리초의 신청은 서버 내부 접수 순번으로 구분합니다.</p>
      <div class="table-wrap">
        <table>
          <thead>
            <tr><th>순위</th><th>이름</th><th>멤버십 코드</th><th>접수 시각(KST)</th><th>구분</th></tr>
          </thead>
          <tbody>${page.rows.map(rowHtml).join('')}</tbody>
        </table>
      </div>
      ${page.total ? '' : '<p>제출된 답변이 없습니다.</p>'}
      ${page.rows.length < page.total ? `<button type="button" class="secondary top-space" id="more-results">더 보기 (${page.rows.length} / ${page.total})</button>` : ''}
    `;
    let shown = page.rows.length;
    const more = el.querySelector('#more-results');
    if (more) more.onclick = async () => {
      more.disabled = true;
      try {
        const next = await api(`/forms/${id}/ranking?offset=${shown}&limit=${PAGE}`);
        el.querySelector('tbody').insertAdjacentHTML('beforeend', next.rows.map(rowHtml).join(''));
        shown += next.rows.length;
        if (shown >= next.total) more.remove();
        else more.textContent = `더 보기 (${shown} / ${next.total})`;
      } catch (e) {
        toast(e.message);
      } finally {
        more.disabled = false;
      }
    };
  };

  // 마감 순간 열려 있는 모든 페이지가 동시에 요청하지 않도록 집계 완료 시각 이후 0~2초 사이에 흩어서 조회
  let loaded = false;
  let loading = false;
  let nextTry = Date.parse(d.resultsAt || f.expiresAt) + Math.random() * 2000;
  const tick = async () => {
    if (!document.querySelector('#phase')) return;
    document.querySelector('#phase').textContent = phase(f);
    b.textContent = d.mine ? '나의 답변 확인하기' : (now() >= Date.parse(f.expiresAt) ? '신청 마감' : (!currentUser ? '로그인 후 폼 제출' : '폼 제출'));
    b.disabled = !d.mine && (now() < Date.parse(f.startsAt) - 600000 || now() >= Date.parse(f.expiresAt));

    if (loaded || loading || now() < Date.parse(f.expiresAt)) return;
    if (now() < nextTry) {
      const el = document.querySelector('#results');
      if (!el.innerHTML) el.innerHTML = '<h2 class="top-space">최종 순위</h2><p class="muted">결과를 집계하고 있습니다...</p>';
      return;
    }
    loading = true;
    try {
      renderResults(await api(`/forms/${id}/ranking?offset=0&limit=${PAGE}`));
      loaded = true;
    } catch (e) {
      nextTry = now() + 1000 + Math.random() * 2000; // 실패 시 200ms마다가 아니라 1~3초 뒤 재시도
    } finally {
      loading = false;
    }
  };
  tick();
  timer = setInterval(tick, 200);
}

function showMine(r) {
  document.querySelector('#mine').innerHTML = `
    <h2 class="top-space">나의 답변</h2>
    <dl class="summary">
      <dt>멤버십 코드</dt><dd>${r.code}</dd>
      <dt>이름</dt><dd>${esc(r.name)}</dd>
      ${r.birthDate ? `<dt>생년월일</dt><dd>${esc(r.birthDate)}</dd>` : ''}
      <dt>연락처</dt><dd>${esc(r.phone)}</dd>
      ${r.lightstick ? `<dt>응원봉 실물(Ver.1) 소지 여부 (있으면O, 없으면 X)</dt><dd>${esc(r.lightstick)}</dd>` : ''}
      ${r.bubble ? `<dt>버블</dt><dd>${esc(r.bubble)}</dd>` : ''}
      <dt>접수 시각</dt><dd>${date(r.receivedAt)}.${String(new Date(r.receivedAt).getMilliseconds()).padStart(3, '0')}</dd>
      <dt>접수 구분</dt><dd>${r.early ? '조기 제출 · 정상 신청자 뒤 배정' : '정상 접수'}</dd>
    </dl>
    <p class="small">로그인 계정에 신청 내역이 안전하게 보관되어 있습니다.</p>
  `;
}

async function renderWizard(id) {
  const d = await api('/forms/' + id);
  if (d.mine) {
    location.hash = 'form/' + id;
    return;
  }
  const t = await api('/forms/' + id + '/ticket', 'POST');
  const hasBubble = !!d.form.hasBubble;
  const hasLightstick = !!d.form.hasLightstick;
  const steps = ['ticket', 'name', 'birthDate', 'phone'];
  if (hasLightstick) steps.push('lightstick');
  if (hasBubble) steps.push('bubble');
  const totalSteps = steps.length;
  let step = 0;
  const key = 'draft:' + id + ':' + (currentUser ? currentUser.id : '');
  let draft = { name: '', birthDate: '', phone: '', bubble: '', lightstick: '' };
  try {
    draft = { ...draft, ...JSON.parse(sessionStorage.getItem(key)) };
  } catch {}

  const render = () => {
    const isLastStep = step === totalSteps - 1;
    const curStep = steps[step];
    let stepContent = '';
    if (curStep === 'ticket') {
      stepContent = `
        <p class="muted">나의 고유 멤버십 코드 · 자동 적용</p>
        <h2>팬클럽 멤버십 번호 (6자리)</h2>
        <input readonly value="${t.code}" aria-label="멤버십 코드">
        <p class="small">회원님의 고유 멤버십 코드가 중복 없이 자동으로 적용되었습니다.</p>
      `;
    } else if (curStep === 'name') {
      stepContent = `
        <h2>이름 *</h2>
        <div class="notice">절대 실제 개인정보를 적지 마세요. 가상의 이름을 입력하세요.</div>
        <input name="name" maxlength="40" required value="${esc(draft.name)}" placeholder="예: 토끼" autocomplete="off" autofocus>
      `;
    } else if (curStep === 'birthDate') {
      stepContent = `
        <h2>생년월일 *</h2>
        <div class="notice">절대 실제 개인정보를 적지 마세요. 가상의 생년월일을 입력하세요.</div>
        <input name="birthDate" maxlength="20" required value="${esc(draft.birthDate)}" placeholder="예: 000101 (YYMMDD 6자리)" autocomplete="off" autofocus>
      `;
    } else if (curStep === 'phone') {
      stepContent = `
        <h2>연락처 *</h2>
        <div class="notice">절대 실제 개인정보를 적지 마세요. 실제 전화번호 대신 가상 값을 입력하세요.</div>
        <input name="phone" maxlength="30" required value="${esc(draft.phone)}" placeholder="예: 01012345678" autocomplete="off" autofocus>
      `;
    } else if (curStep === 'lightstick') {
      stepContent = `
        <h2>응원봉 실물(Ver.1) 소지 여부 (있으면O, 없으면 X) *</h2>
        <div class="notice">응원봉 실물(Ver.1) 소지 여부를 입력해주세요. (있으면 O, 없으면 X)</div>
        <input name="lightstick" maxlength="20" required value="${esc(draft.lightstick)}" placeholder="예: O 또는 X" autocomplete="off" autofocus>
      `;
    } else if (curStep === 'bubble') {
      const isChecked = draft.bubble === 'O' || (draft.bubble && draft.bubble.trim().length > 0);
      stepContent = `
        <h2>${esc(bubblePrompt(d.form))}</h2>
        <label class="bubble-check-box ${isChecked ? 'checked' : ''}" id="bubble-box">
          <input type="checkbox" name="bubble" value="O" required ${isChecked ? 'checked' : ''}>
          <span class="bubble-check-icon" aria-hidden="true">✓</span>
          <span class="bubble-check-label">O</span>
        </label>
      `;
    }

    app.innerHTML = `
      <div class="wizard">
        <div class="actions">
          <a class="back" href="#form/${id}">← ${esc(d.form.title)}</a>
        </div>
        <div class="progress"><div style="width:${((step + 1) / totalSteps) * 100}%"></div></div>
        <form id="answer">
          <div class="step">
            ${stepContent}
          </div>
          <div class="actions">
            <button type="button" class="secondary" id="prev">${step ? '이전' : '닫기'}</button>
            <button id="next">${isLastStep ? '제출' : '다음'}</button>
          </div>
        </form>
      </div>
    `;

    // autofocus fallback
    const inp = document.querySelector('#answer input:not([readonly]):not([type="checkbox"])');
    if (inp) inp.focus();

    const bubbleInput = document.querySelector('input[name="bubble"]');
    const bubbleBox = document.querySelector('#bubble-box');
    if (bubbleInput && bubbleBox) {
      bubbleInput.onchange = () => {
        bubbleBox.classList.toggle('checked', bubbleInput.checked);
        save();
      };
    }

    document.querySelector('#prev').onclick = () => {
      save();
      if (step) {
        step--;
        render();
      } else {
        location.hash = 'form/' + id;
      }
    };

    document.querySelector('#answer').onsubmit = async e => {
      e.preventDefault();
      save();
      if (curStep === 'bubble' && !draft.bubble) {
        toast('버블 항목을 체크해주세요.');
        return;
      }
      if (step < totalSteps - 1) {
        step++;
        render();
        return;
      }
      e.submitter.disabled = true;
      const originalText = e.submitter.textContent;
      e.submitter.textContent = '제출 중...';
      try {
        await api('/forms/' + id + '/submissions', 'POST', draft);
        sessionStorage.removeItem(key);
        toast('접수가 완료되었습니다.');
        location.hash = 'form/' + id;
      } catch (x) {
        toast(x.message + ' 동일한 제출을 다시 시도해도 중복 접수되지 않습니다.');
        e.submitter.disabled = false;
        e.submitter.textContent = originalText;
      }
    };
  };

  function save() {
    for (const k of ['name', 'birthDate', 'phone', 'lightstick']) {
      const el = document.querySelector(`[name="${k}"]`);
      if (el) draft[k] = el.value;
    }
    const bubbleEl = document.querySelector('input[name="bubble"]');
    if (bubbleEl) {
      draft.bubble = bubbleEl.checked ? 'O' : '';
    }
    sessionStorage.setItem(key, JSON.stringify(draft));
  }

  render();
}

function openDelayModal() {
  const m = document.getElementById('delay-modal');
  if (m) {
    m.classList.remove('hidden');
    document.body.style.overflow = 'hidden';
  }
}
function closeDelayModal() {
  const m = document.getElementById('delay-modal');
  if (m) {
    m.classList.add('hidden');
    document.body.style.overflow = '';
  }
}
window.openDelayModal = openDelayModal;
window.closeDelayModal = closeDelayModal;

window.addEventListener('hashchange', route);
(async () => {
  await checkAuth();
  route();
})();
