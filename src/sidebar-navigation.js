/** Bind the sidebar's single-open-group interaction to its navigation headings. */
export function bindSingleOpenNavigationGroups(root = document) {
  const groups = [...root.querySelectorAll('.navgroup')];

  for (const group of groups) {
    const heading = group.querySelector('.navgrouphead');
    if (!heading) continue;

    heading.addEventListener('click', () => {
      const shouldOpen = !group.classList.contains('open');

      for (const candidate of groups) {
        candidate.classList.remove('open');
        candidate.querySelector('.navgrouphead')?.setAttribute('aria-expanded', 'false');
      }

      if (shouldOpen) {
        group.classList.add('open');
        heading.setAttribute('aria-expanded', 'true');
      }
    });
  }
}
