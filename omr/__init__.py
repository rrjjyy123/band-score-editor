import os

# numpy의 행렬 계산 라이브러리는 코어마다 작업 공간을 미리 잡는다(12스레드에서 270MB). 여기서는 큰 행렬 계산을 안 하므로 하나면 된다.
# numpy를 불러오기 전에 정해야 한다
os.environ.setdefault("OPENBLAS_NUM_THREADS", "1")
