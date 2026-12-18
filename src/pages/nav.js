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

  // 视口中部出现哪个分区就点亮哪个，rootMargin 收窄避免两个分区抢高亮
  const observer = new IntersectionObserver(
    entries => {
      const shown = entries
        .filter(e => e.isIntersecting)
        .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
      if (shown) setActive(shown.target.id);
    },
    { rootMargin: '-15% 0px -70% 0px' }
  );
  document.querySelectorAll('.sec').forEach(sec => observer.observe(sec));
})();
