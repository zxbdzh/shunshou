// 设置页和管理页共用的左导航：点击滚动到分区，滚动时反向高亮。
(function () {
  const navButtons = [...document.querySelectorAll('#nav button')];
  if (!navButtons.length) return;

  function setActive(id) {
    navButtons.forEach(b => b.classList.toggle('active', b.dataset.target === id));
  }

  navButtons.forEach(btn => {
    btn.addEventListener('click', () => {
      setActive(btn.dataset.target);
      document.getElementById(btn.dataset.target).scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  });

  const observer = new IntersectionObserver(
    entries => {
      // 收起列表时可能只有历史区刚进入观察范围；在页顶仍应高亮首区。
      if (window.scrollY === 0) return setActive(navButtons[0].dataset.target);
      const shown = entries
        .filter(e => e.isIntersecting)
        .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
      if (shown) setActive(shown.target.id);
    },
    { rootMargin: '-15% 0px -70% 0px' }
  );
  document.querySelectorAll('.sec').forEach(sec => observer.observe(sec));
})();
