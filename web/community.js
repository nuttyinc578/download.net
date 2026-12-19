// Loaded after store.js in both the website and the isolated Electron renderer.
(() => {
  const route = '/api/community';
  const pages = ['community','developers','betas','reviews'];
  let appId, focusId, requestId = 0;
  let server = desktop ? '' : location.origin;
  const root = () => server ? server + '/store.html' : '';
  const node = (tag, text, className = '') => {
    const el = document.createElement(tag);
    el.className = className;
    el.textContent = text;
    return el;
  };
  function action(title, fn) {
    const button = node('button', title, 'small');
    button.onclick = async () => {
      button.disabled = true;
      try { await fn(); } catch (e) { toast(e.message); }
      finally { button.disabled = false; }
    };
    return button;
  }
  function signIn(page) {
    window.afterLogin = page;
    view('account');
  }
  function showProfile(id) {
    focusId = id;
    view('community');
  }
  function profiles(data) {
    $('#profile-editor').hidden = !account;
    $('#profile-form').elements.bio.value = data.me?.bio || '';
    const list = $('#profiles');
    list.replaceChildren();
    for (const person of data.profiles) {
      const entry = node('article', '', 'community-entry');
      entry.tabIndex = -1;
      entry.id = 'member-' + person.id;
      entry.append(node('span',person.developer ? 'Developer' : 'Member','badge'),
        node('h3',person.name),node('p',person.bio || 'No bio yet.'));
      if (person.id === data.me?.id) entry.append(node('small','Your profile','eyebrow'));
      list.append(entry);
    }
    if (!list.childElementCount) list.append('No public profiles yet.');
    if (focusId) document.getElementById('member-' + focusId)?.focus();
    focusId = null;
  }
  function releases(data, mine) {
    const list = $(mine ? '#my-betas' : '#beta-list');
    list.replaceChildren();
    for (const beta of data.betas) {
      if (mine && beta.owner !== data.me?.id) continue;
      const entry = node('article','','community-entry');
      entry.id = (mine ? 'owned-' : 'release-') + beta.id;
      const by = data.profiles.find(p => p.id === beta.owner);
      const link = node('a','View on GitHub ↗','button small');
      link.href = beta.url;
      link.rel = 'noreferrer';
      link.target = '_blank';
      const actions = node('div','','actions');
      actions.append(link,action(by?.name || 'Creator', () => showProfile(beta.owner)));
      if (mine) actions.append(action('Remove & revoke', async () => {
        if (!confirm('Remove this beta link for everyone, including existing testers?')) return;
        await api(route + '/betas/' + beta.id + '/remove',{});
        clearLink();
        await refresh();
      }));
      entry.append(node('span',beta.isPrivate ? 'Private beta' : 'Public beta','badge'),
        node('h3',beta.title),node('p',beta.url,'tiny'),actions);
      list.append(entry);
    }
    if (!mine) {
      for (const app of apps.filter(a => /\bbeta\b/i.test(a.name))) {
        const entry = node('article','','community-entry');
        entry.append(node('span','Public beta · Reviewed catalog','badge'),node('h3',app.name),
          node('p',app.publisher + ' · ' + app.version,'tiny'),action('View in store',()=>{
            $('#search').value = app.name;
            view('discover');
          }));
        list.append(entry);
      }
    }
    if (!list.childElementCount) list.append(mine ? 'No releases shared yet.' : 'No beta links on this server yet.');
    if (!mine && focusId) document.getElementById('release-' + focusId)?.scrollIntoView();
    focusId = null;
  }
  function reviews(data, items) {
    const own = items.find(r => r.author.id === data.me?.id);
    const form = $('#review-form');
    form.hidden = !account;
    $('#review-login').hidden = !!account;
    form.elements.stars.value = own?.stars || '';
    form.elements.text.value = own?.text || '';
    form.querySelector('button').textContent = own ? 'Update review' : 'Post review';
    const avg = items.reduce((sum,r) => sum + r.stars,0) / items.length;
    $('#rating-summary').textContent = items.length ? avg.toFixed(1) + ' / 5 · ' + items.length + (items.length === 1 ? ' rating' : ' ratings') : 'Be the first to review this release.';
    const list = $('#reviews');
    list.replaceChildren();
    for (const item of items) {
      const entry = node('article','','community-entry');
      entry.append(node('div','★'.repeat(item.stars),'rating'),node('p',item.text),
        action(item.author.name, () => showProfile(item.author.id)),
        node('small',' · ' + new Date(item.updated).toLocaleDateString(),'tiny'));
      list.append(entry);
    }
  }
  async function refresh() {
    const id = ++requestId;
    if (!pages.includes(current)) return;
    await accountReady;
    try {
      const [data, result] = await Promise.all([api(route),current === 'reviews' && api(route + '/reviews/' + appId)]);
      if (id !== requestId) return;
      if (current === 'community') profiles(data);
      if (current === 'reviews') reviews(data,result.reviews);
      if (current === 'betas') releases(data,false);
      if (current === 'developers') {
        $('#join-panel').hidden = !!data.me?.developer;
        $('#dashboard').hidden = !data.me?.developer;
        if (data.me?.developer) {
          $('#launcher-beta').href = data.launcherBeta;
          releases(data,true);
        }
      }
    } catch (error) { if (id === requestId) toast(error.message); }
  }
  function submit(selector, callback) {
    const form = $(selector);
    form.onsubmit = async e => {
      e.preventDefault();
      if (!account) return signIn(current);
      const button = form.querySelector('button');
      button.disabled = true;
      try {
        await callback(Object.fromEntries(new FormData(form)));
        await refresh();
      } catch (error) { toast(error.message); }
      finally { button.disabled = false; }
    };
  }
  function clearLink() {
    $('#share-label').hidden = true;
    $('#share-link').value = '';
  }
  document.addEventListener('store-view',refresh);
  document.addEventListener('catalog-loaded',()=>{if (current === 'betas') refresh();});
  document.addEventListener('signed-out',() => {
    ++requestId;
    clearLink();
    for (const id of ['profiles','reviews','beta-list','my-betas']) $('#'+id).replaceChildren();
    for (const id of ['beta-form','review-form','profile-form','invite-form']) $('#'+id).reset();
    $('#dashboard').hidden = $('#profile-editor').hidden = true;
    $('#launcher-beta').removeAttribute('href');
  });
  $('#catalog').addEventListener('click',event => {
    const button = event.target.closest('[data-reviews]');
    if (!button) return;
    appId = button.dataset.reviews;
    $('#review-title').textContent = apps.find(a => a.id === appId).name + ' reviews';
    $('#reviews').replaceChildren();
    $('#rating-summary').textContent = 'Loading…';
    $('#review-login').hidden = $('#review-form').hidden = true;
    view('reviews');
  });
  $('#review-login').onclick = () => signIn('reviews');
  $('#join-program').onclick = async () => {
    if (!account) return signIn('developers');
    try { await api(route + '/join',{}); await refresh(); }
    catch (error) { toast(error.message); }
  };
  submit('#profile-form',async fields => {
    await api(route + '/profile',fields);
    toast('Public profile saved.');
  });
  submit('#review-form', async ({stars,text}) => {
    await api(route + '/reviews/' + appId,{stars:Number(stars),text});
    toast('Review published.');
  });
  $('#share-link').onclick = e => e.target.select();
  submit('#beta-form', async fields => {
    const result = await api(route + '/betas',{title:fields.title,url:fields.url,private:fields.visibility === 'private'});
    $('#share-link').value = result.token ? root() + '#invite=' + result.token :
      (server ? root() + '#beta=' + result.beta.id : result.beta.url);
    $('#share-label').hidden = false;
    $('#share-link').select();
    $('#beta-form').reset();
  });
  submit('#invite-form', async ({invite}) => {
    const value = invite.trim();
    if (value.includes('#invite=') && !value.startsWith(root() + '#invite=')) {
      throw Error('Use this invitation on its original server. Check your community settings.');
    }
    const token = value.split('#invite=').pop();
    if (!/^[A-F0-9]{64}$/.test(token)) throw Error('Enter a valid invitation code or link.');
    const beta = await api(route + '/redeem',{token});
    focusId = beta.id;
    $('#invite-form').reset();
    toast('Private beta added.');
  });
  function sharedLink() {
    const invite = location.hash.match(/^#invite=([A-F0-9]{64})$/);
    const beta = location.hash.match(/^#beta=([a-f0-9]{32})$/);
    if (invite || beta) {
      history.replaceState(null,'',location.pathname);
      if (invite) $('#invite-form').elements.invite.value = invite[1];
      if (beta) focusId = beta[1];
      view('betas');
    }
  }
  window.addEventListener('hashchange', sharedLink);
  sharedLink();
  if (desktop) window.nutty.settings().then(s => {
    server = s.communityOrigin || '';
    const form = $('#community-server');
    form.hidden = false;
    form.elements.origin.value = server;
    form.onsubmit = async event => {
      event.preventDefault();
      const button = form.querySelector('button');
      button.disabled = true;
      try {
        if (await window.nutty.setCommunity(form.elements.origin.value.trim())) location.reload();
      } catch (error) { toast(error.message); }
      finally { button.disabled = false; }
    };
    $('#background-options').hidden = !s.trayAvailable;
    $('#background').checked = s.background;
    $('#app-auto').checked = s.autoApps;
    $('#vfdn-status').textContent = s.updateStatus;
    if (!server) $('#share-label').firstChild.textContent = 'Private codes work only on this PC. For shared links, use a shared server in Settings. Save this value now.';
    else $('#account-description').textContent = 'Community and account server: ' + server;
    for (const id of ['background','app-auto']) {
      $('#'+id).onchange = async e => {
        const input = e.target;
        input.disabled = true;
        try {
          await window.nutty.setBackground($('#background').checked,$('#app-auto').checked);
          message('#vfdn-status','VFDN preferences saved.');
        } catch (err) { input.checked = !input.checked; toast(err.message); }
        finally { input.disabled = false; }
      };
    }
    window.nutty.onVfdn(text => message('#vfdn-status',text));
  }).catch(err => toast(err.message));
})();
