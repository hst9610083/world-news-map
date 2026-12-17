// 뼈대 확인용 화면. 다음 단계(Next Step 5~7)에서 지도·패널로 바뀐다.
import './style.css';
import countries from '../pipeline/countries.json';

const app = document.querySelector('#app');
const title = document.createElement('h1');
title.textContent = '오늘의 세계 지도';
const list = document.createElement('ul');
for (const c of countries) {
  const li = document.createElement('li');
  li.textContent = `${c.name} (${c.code})`; // AI·외부 글은 항상 textContent로 넣는다
  list.append(li);
}
app.append(title, list);
